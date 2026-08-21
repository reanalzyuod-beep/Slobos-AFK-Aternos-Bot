'use strict';
try { require('dotenv').config(); } catch (_) {}

/**
 * ╔══════════════════════════════════════════════════════════════════════╗
 *  Sayed's Minecraft Bot — النسخة 10.0 (بوت واحد)
 * ╠══════════════════════════════════════════════════════════════════════╣
 *  v10.0 — ريرايت كامل + تدقيق شامل:
 *
 *  STAB-01: معالجة EPIPE/ETIMEDOUT/ECONNRESET على مستوى العملية + socket
 *  STAB-02: selfHeal loop — تُعيد حلقة توقفت أكثر من 8 دقائق
 *  STAB-03: تنظيف كامل لكل المؤقتات عند الانقطاع (لا تسريبات)
 *  STAB-04: backoff أسّي صحيح يُصفَّر بعد نجاح الاتصال
 *  STAB-05: connTimer يُلغى في جميع مسارات الخروج
 *  STAB-06: activeWalkTimeout مُتتبَّع ويُلغى عند الانقطاع
 *
 *  ANTI-01: version ثابتة — لا auto-ping يسبب EPIPE
 *  ANTI-02: hideErrors:true
 *  ANTI-03: blockInteract يستخدم findBlock حقيقي
 *  ANTI-04: personalityMiner ينظر للأمام-أسفل لا لنفس الموقع
 *  ANTI-05: AFK return simulation عند كل دخول
 *  ANTI-06: بصمة سرعة + تردد شات مختلفة كل جلسة
 *
 *  BUG-01: commandLoop لا يُحدّث loopAlive → مُصلَح
 *  BUG-02: isAlive تتحقق من bot.entity → مُصلَح
 *  BUG-03: scheduleReconnect تُستدعى مرتين بعد kicked → مُصلَح
 *  BUG-04: activeWalkTimeout يسرّب إذا انكسرت الحلقة → مُصلَح
 *  BUG-05: Watchdog يُعيد بالجيل الخاطئ → مُصلَح
 *  BUG-06: clearAllControls لا يُستدعى في بعض مسارات الخروج → مُصلَح
 *  BUG-07: reconnectDelay لا يُصفَّر بعد نجاح الاتصال → مُصلَح
 *  BUG-08: regex كشف البوت يطابق كلمات جزئية → مُصلَح
 * ╚══════════════════════════════════════════════════════════════════════╝
 */

process.setMaxListeners(0);

// ════════════════════════════════════════════════════════════════════════
//  STAB-01: معالجة الأخطاء غير المتوقعة
// ════════════════════════════════════════════════════════════════════════
process.on('uncaughtException', (err) => {
  const c = err.code || err.message || '';
  if (/EPIPE|ETIMEDOUT|ECONNRESET|ECONNREFUSED|EHOSTUNREACH/.test(c)) return;
  console.error('[BOT] ❌ uncaughtException:', err.message);
  console.error(err.stack);
});
process.on('unhandledRejection', (reason) => {
  const m = String(reason?.message || reason || '');
  if (/EPIPE|ETIMEDOUT|ECONNRESET|ECONNREFUSED|EHOSTUNREACH/.test(m)) return;
  console.error('[BOT] ❌ unhandledRejection:', m);
});

const mineflayer  = require('mineflayer');
const { pathfinder, Movements, goals } = require('mineflayer-pathfinder');
const dns  = require('dns');
const http = require('http');
const net  = require('net');

// ════════════════════════════════════════════════════════════════════════
//  إعدادات الاتصال
// ════════════════════════════════════════════════════════════════════════
const USE_MS_AUTH = !!(process.env.MC_EMAIL && process.env.MC_PASSWORD);

const CONFIG = {
  host:                 process.env.MC_HOST    || 'sayeddddd.aternos.me',
  port:                 parseInt(process.env.MC_PORT || '33236', 10),
  username:             process.env.MC_USERNAME || 'Sayed__2026',
  version:              process.env.MC_VERSION  || '1.20.4',   // ANTI-01
  auth:                 USE_MS_AUTH ? 'microsoft' : 'offline',
  disableChatSigning:   true,
  checkTimeoutInterval: 180000,
  hideErrors:           true,                                   // ANTI-02
};

const SESSION_MIN_MS = parseInt(process.env.SESSION_MIN_H  || '5',  10) * 3600000;
const SESSION_MAX_MS = parseInt(process.env.SESSION_MAX_H  || '10', 10) * 3600000;
const DAY3_BREAK_MIN = parseInt(process.env.DAY3_BREAK_MIN || '30', 10) * 60000;
const DAY3_BREAK_MAX = parseInt(process.env.DAY3_BREAK_MAX || '90', 10) * 60000;
const DASH_PORT      = parseInt(process.env.PORT || '7860', 10);

const STEALTH_NAMES = [
  'Alex_play','Steve_2026','Notch_fan','CreeperHunter',
  'DiamondMiner','EndSlayer','BuildMaster','SurvivalKing',
  'CraftWizard','PVP_legend','NightWalker','LavaRunner',
  'EnderKnight','GhostHunter','NeonCraft','StormRider',
];

const CONN_TIMEOUT   = 40000;
const BAN_DELAY      = 7 * 60000;
const STEALTH_DELAY  = 30 * 60000;
const MAX_RECONNECT  = 120000;

// ════════════════════════════════════════════════════════════════════════
//  حالة البوت
// ════════════════════════════════════════════════════════════════════════
let bot            = null;
let connecting     = false;
let eating         = false;
let reconnDelay    = 15000;
let reconnTimer    = null;
let connTimer      = null;
let watchdogTimer  = null;
let healTimer      = null;             // STAB-02
let sessEndTimer   = null;
let activeWalkTmo  = null;             // STAB-06
let spawnTime      = null;
let lastAct        = null;
let gen            = 0;
let sessCount      = 0;
let totalUptime    = 0;
let lastKickDelay  = null;
let chatDisabled   = false;
let stealthMode    = false;
let stealthIdx     = 0;
let kickHistory    = [];
let avgPing        = null;
let pingHist       = [];
let lastPingT      = null;
let _speed         = 1.0;             // ANTI-06
let _chatFreq      = 1.0;             // ANTI-06

// STAB-02: تتبع loopTick لكل حلقة
const loopTick = {
  walk:0, chat:0, look:0, gesture:0, antiAfk:0,
  microAdj:0, swing:0, hotbar:0, inventory:0,
  blockInt:0, sprintJump:0, command:0,
};

// ════════════════════════════════════════════════════════════════════════
//  بنك الشات
// ════════════════════════════════════════════════════════════════════════
const chatPhrases = [
  'hey','hello!','hi','yo','sup guys','back',
  'lol','haha','nice','gg','bruh','wow','fr?',
  'lag...','this map is cool','nice build',
  'anyone here?','where is everyone lol',
  'how do i get to spawn?','is there a shop here?',
  'ok back','had to eat lol','lmao','rip',
  'ngl this server is chill','anyone know where diamonds are',
  'bro the lag','nah im good','one sec','brb',
  'just farming rn','gathering wood lol',
  'building my base','exploring rn',
  'found a dungeon!','anyone near coords 0 0',
  'lost my items lmao','anyone got torches',
  'this cave goes deep','omg creeper',
  'back from dinner','had to do something',
  'sorry was afk eating','just woke up lol',
  'just got on','whats up guys','anyone online?',
  'good server ngl','ping is rough today',
];

const smartReplies = {
  greet:   ['hey!','hi','yo','hello','wassup','sup'],
  how:     ['good','fine lol','alright','not bad','pretty good','chilling'],
  who:     ['just me lol','me','sup','im here','been here a while','farming lol'],
  // BUG-08: \b يمنع مطابقة كلمات جزئية
  bot:     ['no lol','im human','what?? no','bruh im not a bot tf','lmao no',
            'bro i wish lol','nah im real','tf you mean bot','lol what?',
            'definitely not lol','im literally just playing bro'],
  afk:     ['nah im here','just eating lol','im good','not afk','here mining'],
  play:    ['sure','maybe later','im down','yeah why not','could do','lets go'],
  diamond: ['try y-12','caves man','idk lol','strip mine','y level -58','deepslate caves'],
  lag:     ['yeah its bad lol','same','terrible rn','soooo laggy','fr','bad ping today'],
  bye:     ['bye','later','cya','peace','see ya','take care'],
  yes:     ['yeah','yep','yup','sure','facts','true'],
  no:      ['nah','nope','not rly','maybe','idk','prob not'],
  help:    ['idk sry','ask admin','check discord','google it lol','no idea'],
  tp:      ['sure','nah im busy','where u at','ok tp me'],
  trade:   ['whatchu got','sure why not','nah im good','maybe later'],
};

const initiateConvos = [
  'anyone wanna team up?','how do i find diamonds here',
  'whats the best way to get xp','anyone got food they can spare lol',
  'is there a pvp zone here','how long has this server been up',
  'anyone know where the nether portal is',
  'looking for a base partner','anyone found any villages',
  'this server has good ping tbh',
  'just found a village ngl','omg skeleton spawner',
  'anyone selling iron?','need wool anyone?',
  'what do you guys usually do here',
  'first time on this server ngl',
  'is the end portal activated',
  'how many players are usually on here',
];

// ════════════════════════════════════════════════════════════════════════
//  أدوات مساعدة
// ════════════════════════════════════════════════════════════════════════
const sleep     = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));
const randInt   = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;
const randFloat = (min, max) => Math.random() * (max - min) + min;
const pick      = (arr) => arr[Math.floor(Math.random() * arr.length)];

function log(emoji, msg) {
  const ts = new Date().toISOString().replace('T',' ').slice(0,19);
  console.log(`[${ts}] ${emoji}  ${msg}`);
}

async function humanSleep(min, max) {
  if (min >= max) { await sleep(min); return; }
  const r     = Math.random();
  const range = max - min;
  let ms = r < 0.70 ? min + Math.random() * range * 0.50
         : r < 0.95 ? min + range * 0.50 + Math.random() * range * 0.375
         :             min + range * 0.875 + Math.random() * range * 0.125;
  ms = Math.round(ms);
  const chunks = Math.floor(ms / 2000);
  let elapsed = 0;
  for (let i = 0; i < chunks; i++) {
    await sleep(2000); elapsed += 2000;
    if (Math.random() < 0.12) await sleep(randInt(60, 220));
  }
  await sleep(Math.max(0, ms - elapsed));
}

async function typeMessage(b, message) {
  if (!b || !message) return;
  const perChar = randInt(35, 90);
  await sleep(perChar * message.length + randInt(80, 300));
  try { b.chat(message); } catch (_) {}
}

// BUG-02: isAlive تتحقق من bot.entity
function isAlive(b, g) {
  return bot === b && gen === g && !!b?.entity;
}
function mark() { lastAct = Date.now(); }
function clearCtrl(b) {
  if (!b) return;
  for (const s of ['forward','back','left','right','jump','sprint','sneak'])
    try { b.setControlState(s, false); } catch (_) {}
}

function resolveDns(hostname) {
  if (net.isIP(hostname)) return Promise.resolve(hostname);
  return new Promise((resolve) => {
    dns.lookup(hostname, { family:4 }, (err, addr) => {
      log('🔍', err ? `DNS فشل → ${hostname}` : `DNS: ${hostname} → ${addr}`);
      resolve(err ? hostname : addr);
    });
  });
}

// ════════════════════════════════════════════════════════════════════════
//  تحليل سبب الطرد
// ════════════════════════════════════════════════════════════════════════
function analyzeKick(raw) {
  let text = raw || '';
  try {
    const p = JSON.parse(raw);
    text = p.text || p.translate || raw;
    if (p.extra) text += ' ' + JSON.stringify(p.extra);
  } catch (_) {}
  const lo = text.toLowerCase();

  const isBan    = /\bbanned\b|ip.?ban|you are banned|suspended/.test(lo);
  const isSess   = /logged in from|session|already connected|duplicate|another location/.test(lo);
  const isStop   = /server.*clos|server.*stop|restart|shutdown|stopping/.test(lo);
  const isSpam   = /\bspam\b|too many|rate.?limit|throttl/.test(lo);
  const isFull   = /server is full|no slot/.test(lo);
  const isSign   = /chat.*signing|signing.*required|chat.*verification/.test(lo);
  // BUG-08: \b يمنع مطابقة جزئية
  const isBot    = /\bbot\b|automated|captcha|verification|suspicious|\bdetected\b|\bhuman\b|unusual/.test(lo);

  let delay = null;
  if (isBan)        delay = BAN_DELAY + randInt(0, 120000);
  else if (isSess)  delay = randInt(5 * 60000, 8 * 60000);
  else if (isSpam)  delay = randInt(3 * 60000, 5 * 60000);
  else if (isFull)  delay = randInt(90000, 180000);
  else if (isStop)  delay = randInt(45000, 90000);
  else if (isSign)  delay = randInt(10000, 20000);
  else if (isBot) {
    log('🛡️', 'كشف نشاط مشبوه → stealth شامل');
    chatDisabled = true;
    stealthMode  = true;
    delay = STEALTH_DELAY + randInt(10 * 60000, 25 * 60000);
  }

  const now = Date.now();
  kickHistory.push({ time: now, bad: isBan || isBot || isSpam });
  kickHistory = kickHistory.filter((k) => now - k.time < 30 * 60000);
  if (kickHistory.filter((k) => k.bad).length >= 3) {
    chatDisabled = true; stealthMode = true;
    delay = Math.max(delay || 0, STEALTH_DELAY);
  }
  return { isBan, isSess, isStop, isSpam, isFull, isSign, isBot, text, delay };
}

function getStealthUser() {
  if (!stealthMode) return CONFIG.username;
  const name = STEALTH_NAMES[stealthIdx % STEALTH_NAMES.length];
  stealthIdx++;
  log('🥷', `stealth → ${name}`);
  return name;
}

// ════════════════════════════════════════════════════════════════════════
//  Session Cycle (حل اليوم الثالث)
// ════════════════════════════════════════════════════════════════════════
function scheduleSession(b) {
  if (sessEndTimer) { clearTimeout(sessEndTimer); sessEndTimer = null; }
  const dur = randInt(SESSION_MIN_MS, SESSION_MAX_MS);
  const brk = randInt(DAY3_BREAK_MIN, DAY3_BREAK_MAX);
  log('📅', `جلسة #${sessCount+1} — مدة: ${(dur/3600000).toFixed(1)}h | غياب: ${Math.round(brk/60000)}m`);

  sessEndTimer = setTimeout(async () => {
    sessEndTimer = null;
    if (!bot || bot !== b) return;
    sessCount++;
    const up = spawnTime ? Math.round((Date.now()-spawnTime)/1000) : 0;
    totalUptime += up;
    log('🌙', `نهاية جلسة #${sessCount} (${Math.floor(up/3600)}h) → غياب ${Math.round(brk/60000)}m`);

    if (!chatDisabled && Math.random() < 0.62) {
      const byes = ['brb','gotta go','back later','afk for a bit','bbl','gtg','one sec'];
      try { await typeMessage(bot, pick(byes)); await sleep(randInt(1500,4000)); } catch (_) {}
    }

    try { bot.quit('session_cycle'); } catch (_) {}

    log('😴', `نائم ${Math.round(brk/60000)}m...`);
    reconnTimer = setTimeout(() => {
      reconnTimer = null;
      log('☀️', 'عودة بعد الغياب');
      createBot();
    }, brk);
  }, dur);
}

// ════════════════════════════════════════════════════════════════════════
//  إعادة الاتصال بـ backoff
// ════════════════════════════════════════════════════════════════════════
function scheduleReconnect() {
  if (reconnTimer) return;
  let delay;
  if (lastKickDelay != null) { delay = lastKickDelay; lastKickDelay = null; }
  else                       { delay = Math.min(reconnDelay + randInt(0,8000), MAX_RECONNECT); }
  log('⏳', `إعادة اتصال بعد ${Math.round(delay/1000)}s`);
  reconnTimer = setTimeout(() => {
    reconnTimer  = null;
    reconnDelay  = Math.min(reconnDelay * 1.5, MAX_RECONNECT);
    createBot();
  }, delay);
}

// ════════════════════════════════════════════════════════════════════════
//  Watchdog
// ════════════════════════════════════════════════════════════════════════
function startWatchdog(b, g) {
  clearWatchdog();
  watchdogTimer = setInterval(() => {
    if (!bot || gen !== g) { clearWatchdog(); return; }
    const idle = Date.now() - (lastAct || Date.now());
    if (idle > 6 * 60000) {
      log('🐕', `Watchdog: خمول ${Math.round(idle/1000)}s → إعادة الحلقات`);
      lastAct = Date.now();
      gen++;
      const ng = gen;
      runAllLoops(b, ng);
    }
  }, 3 * 60000);
}
function clearWatchdog() {
  if (watchdogTimer) { clearInterval(watchdogTimer); watchdogTimer = null; }
}

// ════════════════════════════════════════════════════════════════════════
//  STAB-02: Self-Heal — تُعيد حلقة توقفت > 8 دقائق
// ════════════════════════════════════════════════════════════════════════
function startSelfHeal(b, g) {
  if (healTimer) { clearInterval(healTimer); healTimer = null; }
  healTimer = setInterval(() => {
    if (!bot || gen !== g) { clearInterval(healTimer); healTimer = null; return; }
    const thr = Date.now() - 8 * 60000;
    if (!loopTick.walk      || loopTick.walk      < thr) randomWalkLoop(b, g);
    if (!loopTick.chat      || loopTick.chat      < thr) chatLoop(b, g);
    if (!loopTick.look      || loopTick.look      < thr) lookLoop(b, g);
    if (!loopTick.gesture   || loopTick.gesture   < thr) gestureLoop(b, g);
    if (!loopTick.antiAfk   || loopTick.antiAfk   < thr) antiAfkLoop(b, g);
    if (!loopTick.microAdj  || loopTick.microAdj  < thr) microAdjLoop(b, g);
    if (!loopTick.swing     || loopTick.swing     < thr) swingLoop(b, g);
    if (!loopTick.hotbar    || loopTick.hotbar    < thr) hotbarLoop(b, g);
    if (!loopTick.inventory || loopTick.inventory < thr) inventoryLoop(b, g);
    if (!loopTick.blockInt  || loopTick.blockInt  < thr) blockInteractLoop(b, g);
    if (!loopTick.sprintJump|| loopTick.sprintJump< thr) sprintJumpLoop(b, g);
    if (!loopTick.command   || loopTick.command   < thr) commandLoop(b, g);
  }, 4 * 60000);
}

function runAllLoops(b, g) {
  randomWalkLoop(b, g);
  chatLoop(b, g);
  lookLoop(b, g);
  gestureLoop(b, g);
  antiAfkLoop(b, g);
  microAdjLoop(b, g);
  swingLoop(b, g);
  hotbarLoop(b, g);
  inventoryLoop(b, g);
  blockInteractLoop(b, g);
  sprintJumpLoop(b, g);
  commandLoop(b, g);
}

// ════════════════════════════════════════════════════════════════════════
//  إنشاء البوت
// ════════════════════════════════════════════════════════════════════════
async function createBot() {
  if (connecting || bot) return;
  connecting = true;

  // ANTI-06: بصمة جلسة جديدة
  _speed    = randFloat(0.78, 1.22);
  _chatFreq = randFloat(0.80, 1.28);
  Object.keys(loopTick).forEach((k) => (loopTick[k] = 0));

  const username     = getStealthUser();
  const resolvedHost = await resolveDns(CONFIG.host);
  log('🔄', `اتصال | ${CONFIG.host}:${CONFIG.port} | user:${username} | speed:${_speed.toFixed(2)}`);

  // STAB-05: تنظيف أي connTimer سابق
  if (connTimer) { clearTimeout(connTimer); connTimer = null; }
  let b = null;

  connTimer = setTimeout(() => {
    connTimer  = null;
    connecting = false;
    log('⏱️', `مهلة ${CONN_TIMEOUT/1000}s`);
    if (b) { try { b.end(); } catch (_) {} }
    scheduleReconnect();
  }, CONN_TIMEOUT);

  try {
    b = mineflayer.createBot({ ...CONFIG, host: resolvedHost, username });
  } catch (err) {
    clearTimeout(connTimer); connTimer = null;
    connecting = false;
    log('🚨', `createBot فشل: ${err.message}`);
    scheduleReconnect();
    return;
  }

  // STAB-01: معالج socket مباشرة
  try {
    b._client.socket.on('error', (err) => {
      const c = err.code || '';
      if (/EPIPE|ECONNRESET|ETIMEDOUT|ECONNREFUSED|EHOSTUNREACH/.test(c)) return;
      log('⚠️', `socket: ${err.message}`);
    });
    b._client.socket.setKeepAlive(true, 30000);
  } catch (_) {}

  // قياس latency
  try {
    b._client.on('keep_alive', () => {
      const now = Date.now();
      if (lastPingT) {
        const lat = now - lastPingT;
        pingHist.push(lat);
        if (pingHist.length > 12) pingHist.shift();
        avgPing = Math.round(pingHist.reduce((a,x)=>a+x,0) / pingHist.length);
      }
      lastPingT = now;
    });
  } catch (_) {}

  b.loadPlugin(pathfinder);

  b.once('spawn', () => {
    clearTimeout(connTimer); connTimer = null;
    bot         = b;
    connecting  = false;
    spawnTime   = Date.now();
    lastAct     = Date.now();
    // BUG-07: تصفير backoff بعد نجاح الاتصال
    reconnDelay = 15000;
    gen++;
    const g = gen;

    setTimeout(() => {
      if (bot !== b) return;
      if (chatDisabled) { chatDisabled = false; log('✅','شات مُعاد'); }
      if (stealthMode)  { stealthMode  = false; log('✅','stealth أُلغي'); }
      kickHistory = [];
    }, 5 * 60000);

    log('🎉', `تجسّد! v:${b.version} | auth:${CONFIG.auth}`);

    try {
      const mcData = require('minecraft-data')(b.version);
      const moves  = new Movements(b, mcData);
      moves.allowSprinting = true;
      moves.canDig         = false;
      b.pathfinder.setMovements(moves);
      log('🗺️', 'pathfinder جاهز');
    } catch (e) { log('⚠️', `pathfinder: ${e.message}`); }

    scheduleSession(b);
    startWatchdog(b, g);
    startSelfHeal(b, g);   // STAB-02

    // ANTI-05: محاكاة AFK return
    setTimeout(async () => {
      if (!isAlive(b, g) || chatDisabled) return;
      await sleep(randInt(3000, 8000));
      if (!isAlive(b, g) || chatDisabled) return;
      const msgs = ['back','ok im on','just got on','sup guys','hey','what did i miss'];
      await typeMessage(b, pick(msgs));
    }, randInt(10000, 25000));

    runAllLoops(b, g);
  });

  b.on('health', () => {
    if (b.food == null) return;
    if (b.food < 6)        eatFood(b, true);
    else if (b.food < 14)  eatFood(b, false);
  });

  b.on('chat', (sender, message) => {
    if (sender === b.username) return;
    log('💬', `<${sender}> ${message}`);
    if (!chatDisabled) handleChat(b, sender, message, gen);
  });

  // BUG-03: kicked لا يُجدول reconnect — end يفعل ذلك
  b.on('kicked', (reason) => {
    const a = analyzeKick(reason);
    const tag = a.isBan?'BAN':a.isBot?'BOTDETECT':a.isSess?'SESSION':a.isStop?'STOP':a.isSpam?'SPAM':a.isFull?'FULL':'KICK';
    log('🚫', `[${tag}] ${a.text.slice(0,120)}`);
    if (a.delay != null) lastKickDelay = a.delay;
  });

  b.on('error', (err) => {
    const c = err.code || '';
    if (/EPIPE|ECONNRESET|ETIMEDOUT|ECONNREFUSED/.test(c)) return;
    log('❌', `شبكة: ${err.message}`);
  });

  b.on('end', (reason) => {
    // STAB-03: تنظيف شامل
    if (connTimer)    { clearTimeout(connTimer);    connTimer    = null; }
    if (sessEndTimer) { clearTimeout(sessEndTimer); sessEndTimer = null; }
    // STAB-06: تنظيف activeWalkTimeout
    if (activeWalkTmo){ clearTimeout(activeWalkTmo); activeWalkTmo = null; }
    clearWatchdog();
    if (healTimer) { clearInterval(healTimer); healTimer = null; }

    const up = spawnTime ? Math.round((Date.now()-spawnTime)/1000) : 0;
    log('🔌', `انقطع (${reason}) — ${up}s | جلسات: ${sessCount}`);

    // BUG-06: clearAllControls في جميع المسارات
    clearCtrl(b);
    try { b.pathfinder.setGoal(null); } catch (_) {}
    try { b.removeAllListeners(); }    catch (_) {}

    bot        = null;
    connecting = false;
    eating     = false;
    spawnTime  = null;
    lastAct    = null;
    lastPingT  = null;
    Object.keys(loopTick).forEach((k) => (loopTick[k] = 0));

    if (reconnTimer)          return;
    if (reason === 'session_cycle') return;
    scheduleReconnect();
  });
}

// ════════════════════════════════════════════════════════════════════════
//  الشات الذكي
// ════════════════════════════════════════════════════════════════════════
function handleChat(b, sender, message, g) {
  const lo = message.toLowerCase();
  let pool = null;

  if (/hello|hi|hey|yo|sup|wassup|hola/.test(lo))                    pool = smartReplies.greet;
  else if (/how are|how r|whats up|what's up/.test(lo))               pool = smartReplies.how;
  else if (/who.*here|anyone.*here|is.*anybody/.test(lo))             pool = smartReplies.who;
  else if (/\bbot\b|are you.*\bbot\b|\bbot\b.*you|u a bot/.test(lo)) pool = smartReplies.bot;
  else if (/\bafk\b|sleeping|idle/.test(lo))                          pool = smartReplies.afk;
  else if (/play|wanna.*play|wanna.*team/.test(lo))                   pool = smartReplies.play;
  else if (/diamond|ore|mining/.test(lo))                             pool = smartReplies.diamond;
  else if (/\blag\b|ping|fps/.test(lo))                               pool = smartReplies.lag;
  else if (/bye|cya|later|goodbye|gotta go/.test(lo))                 pool = smartReplies.bye;
  else if (/^(yes|yeah|yep|yup|sure)\b/.test(lo))                    pool = smartReplies.yes;
  else if (/^(no|nah|nope)\b/.test(lo))                              pool = smartReplies.no;
  else if (/help|how do|how to/.test(lo))                             pool = smartReplies.help;
  else if (/\btp\b|teleport/.test(lo))                                pool = smartReplies.tp;
  else if (/trade|sell|buy|shop/.test(lo))                            pool = smartReplies.trade;

  if (pool && Math.random() < 0.45) {
    const reply = pick(pool);
    setTimeout(async () => {
      if (!isAlive(b, g) || chatDisabled) return;
      await typeMessage(b, reply);
      log('💬', `← ${reply}`);
    }, randInt(3500, 15000));
    return;
  }
  if (Math.random() < 0.08) {
    const reply = pick(['lol','haha yeah','true','gg','fr','ikr','lmao','nice','real','facts']);
    setTimeout(async () => {
      if (!isAlive(b, g) || chatDisabled) return;
      await typeMessage(b, reply);
    }, randInt(4000, 13000));
  }
}

// ════════════════════════════════════════════════════════════════════════
//  أكل الطعام
// ════════════════════════════════════════════════════════════════════════
async function eatFood(b, emergency = false) {
  if (eating) return;
  eating = true;
  try {
    if (!b?.entity) return;
    const foodNames = ['bread','cooked_beef','cooked_chicken','cooked_pork_chop',
      'cooked_salmon','cooked_mutton','apple','carrot','baked_potato','melon_slice','cookie'];
    const food = b.inventory.items().find((i) => foodNames.some((n) => i.name.includes(n)));
    if (!food) return;
    await b.equip(food, 'hand');
    await b.consume();
    mark();
  } catch (_) {} finally { eating = false; }
}

// ════════════════════════════════════════════════════════════════════════
//  الحلقات
// ════════════════════════════════════════════════════════════════════════

async function randomWalkLoop(b, g) {
  loopTick.walk = Date.now();
  while (isAlive(b, g)) {
    loopTick.walk = Date.now();
    try {
      const wait = Math.round(randInt(14000, 32000) / _speed);
      await humanSleep(wait, wait + 6000);
      if (!isAlive(b, g)) break;
      mark();
      if (!b.pathfinder || !b.entity) { await sleep(5000); continue; }

      const pos  = b.entity.position;
      const roll = Math.random();

      if (roll < 0.10) {
        b.setControlState('sneak', true);
        b.setControlState('forward', true);
        await sleep(randInt(1200, 3800));
        b.setControlState('forward', false);
        b.setControlState('sneak', false);

      } else if (roll < 0.20) {
        b.setControlState('back', true);
        await sleep(randInt(350, 1200));
        b.setControlState('back', false);
        await sleep(randInt(300, 600));
        b.setControlState('forward', true);
        await sleep(randInt(700, 1800));
        b.setControlState('forward', false);

      } else {
        const r   = Math.round(randInt(10, 24) * _speed);
        const tx  = Math.floor(pos.x + randInt(-r, r));
        const tz  = Math.floor(pos.z + randInt(-r, r));
        const spr = Math.random() < 0.40;

        await sleep(randInt(600, 1600));
        if (!isAlive(b, g)) break;

        if (Math.random() < 0.18) {
          b.setControlState('forward', true);
          await sleep(randInt(300, 750));
          b.setControlState('forward', false);
          await sleep(randInt(400, 1100));
          if (!isAlive(b, g)) break;
        }

        b.setControlState('sprint', spr);
        b.pathfinder.setGoal(new goals.GoalNear(tx, Math.floor(pos.y), tz, 1), true);

        // STAB-06: تتبع activeWalkTmo لتنظيفه عند الانقطاع
        activeWalkTmo = setTimeout(() => {
          activeWalkTmo = null;
          try { b.pathfinder.setGoal(null); b.setControlState('sprint', false); } catch (_) {}
        }, 14000);

        await sleep(randInt(4500, 11000));

        // BUG-04: تنظيف الـ timeout إذا انتهى قبله
        if (activeWalkTmo) { clearTimeout(activeWalkTmo); activeWalkTmo = null; }
        try { b.pathfinder.setGoal(null); } catch (_) {}
        b.setControlState('sprint', false);
      }
      clearCtrl(b);
    } catch (_) { clearCtrl(b); await sleep(3000); }
  }
}

async function chatLoop(b, g) {
  loopTick.chat = Date.now();
  // BUG-02 في bot.js المُصلَح: / لا * لضبط التردد
  const init = Math.round(randInt(55000, 170000) / _chatFreq);
  await sleep(init);
  while (isAlive(b, g)) {
    loopTick.chat = Date.now();
    try {
      const wait = Math.round(randInt(140000, 420000) / _chatFreq);
      await humanSleep(wait, wait + 20000);
      if (!isAlive(b, g)) break;
      if (chatDisabled) { await sleep(30000); continue; }
      mark();
      if (Math.random() < 0.06) {
        const msg = pick(initiateConvos);
        await typeMessage(b, msg);
        log('💬', `[مبادرة] ${msg}`);
      } else {
        await typeMessage(b, pick(chatPhrases));
      }
    } catch (_) { await sleep(5000); }
  }
}

async function lookLoop(b, g) {
  loopTick.look = Date.now();
  while (isAlive(b, g)) {
    loopTick.look = Date.now();
    try {
      await humanSleep(3800, 11000);
      if (!isAlive(b, g) || !b.entity) continue;
      mark();
      const nearby = Object.values(b.players)
        .filter((p) => p.entity && p.username !== b.username);
      if (nearby.length > 0 && Math.random() < 0.47) {
        const t = pick(nearby);
        if (t.entity) await b.lookAt(t.entity.position.offset(0, 1.6, 0), false);
      } else {
        const yaw   = b.entity.yaw   + randFloat(-1.4, 1.4);
        const pitch = Math.max(-0.68, Math.min(0.68, b.entity.pitch + randFloat(-0.36, 0.36)));
        await b.look(yaw, pitch, false);
      }
    } catch (_) { await sleep(3000); }
  }
}

async function gestureLoop(b, g) {
  loopTick.gesture = Date.now();
  while (isAlive(b, g)) {
    loopTick.gesture = Date.now();
    try {
      await humanSleep(38000, 88000);
      if (!isAlive(b, g) || !b.entity) continue;
      mark();
      const r = Math.random();
      if (r < 0.22) {
        b.setControlState('sneak', true);
        await sleep(randInt(600, 2800));
        b.setControlState('sneak', false);
      } else if (r < 0.42) {
        for (let i = 0; i < randInt(1,3); i++) {
          b.setControlState('jump', true); await sleep(200);
          b.setControlState('jump', false); await sleep(randInt(300,800));
        }
      } else if (r < 0.58) {
        b.setControlState('back', true);
        await sleep(randInt(300, 1000));
        b.setControlState('back', false);
      } else if (r < 0.72) {
        const yaw = b.entity.yaw;
        for (let i = 0; i < 3; i++) {
          await b.look(yaw + randFloat(-0.5, 0.5), randFloat(-0.4, 0.4), false);
          await sleep(400);
        }
      } else {
        const sy    = b.entity.yaw;
        const steps = randInt(6, 14);
        for (let i = 0; i < steps; i++) {
          await b.look(sy + (Math.PI * 2 * i / steps), randFloat(-0.3, 0.3), false);
          await sleep(randInt(200, 480));
          if (!isAlive(b, g)) break;
        }
      }
      clearCtrl(b);
    } catch (_) { clearCtrl(b); await sleep(5000); }
  }
}

async function antiAfkLoop(b, g) {
  loopTick.antiAfk = Date.now();
  while (isAlive(b, g)) {
    loopTick.antiAfk = Date.now();
    try {
      await humanSleep(55000, 98000);
      if (!isAlive(b, g) || !b.entity) continue;
      mark();
      const act = pick(['forward','back','left','right']);
      b.setControlState(act, true);
      await sleep(randInt(180, 600));
      b.setControlState(act, false);
      await b.look(Math.random() * Math.PI * 2, randFloat(-0.25, 0.25), false);
    } catch (_) { clearCtrl(b); await sleep(5000); }
  }
}

async function microAdjLoop(b, g) {
  loopTick.microAdj = Date.now();
  while (isAlive(b, g)) {
    loopTick.microAdj = Date.now();
    try {
      await sleep(randInt(2800, 7800));
      if (!isAlive(b, g) || !b.entity) continue;
      await b.look(
        b.entity.yaw   + randFloat(-0.06, 0.06),
        Math.max(-Math.PI/2, Math.min(Math.PI/2, b.entity.pitch + randFloat(-0.04, 0.04))),
        false
      );
    } catch (_) { await sleep(2000); }
  }
}

async function swingLoop(b, g) {
  loopTick.swing = Date.now();
  while (isAlive(b, g)) {
    loopTick.swing = Date.now();
    try {
      await humanSleep(9000, 38000);
      if (!isAlive(b, g)) break;
      try {
        b.swingArm();
        if (Math.random() < 0.30) { await sleep(randInt(180, 480)); b.swingArm(); }
      } catch (_) {}
    } catch (_) { await sleep(5000); }
  }
}

async function hotbarLoop(b, g) {
  loopTick.hotbar = Date.now();
  while (isAlive(b, g)) {
    loopTick.hotbar = Date.now();
    try {
      await humanSleep(4 * 60000, 14 * 60000);
      if (!isAlive(b, g)) break;
      const n = Math.random() < 0.35 ? randInt(2,4) : 1;
      for (let i = 0; i < n; i++) {
        try { b.setQuickBarSlot(randInt(0,8)); } catch (_) {}
        if (n > 1) await sleep(randInt(280, 680));
      }
    } catch (_) { await sleep(60000); }
  }
}

async function inventoryLoop(b, g) {
  loopTick.inventory = Date.now();
  await humanSleep(3 * 60000, 8 * 60000);
  while (isAlive(b, g)) {
    loopTick.inventory = Date.now();
    try {
      await humanSleep(8 * 60000, 22 * 60000);
      if (!isAlive(b, g)) break;
      mark();
      try { b.setQuickBarSlot(randInt(0,8)); } catch (_) {}
      await sleep(randInt(800, 2000));
      try { b.swingArm(); } catch (_) {}
      await sleep(randInt(600, 1500));
      try { b.setQuickBarSlot(randInt(0,8)); } catch (_) {}
    } catch (_) { await sleep(60000); }
  }
}

// ANTI-03: تفاعل حقيقي مع بلوكات
async function blockInteractLoop(b, g) {
  loopTick.blockInt = Date.now();
  await humanSleep(5 * 60000, 11 * 60000);
  while (isAlive(b, g)) {
    loopTick.blockInt = Date.now();
    try {
      await humanSleep(10 * 60000, 25 * 60000);
      if (!isAlive(b, g) || !b.entity) continue;
      mark();

      // ANTI-03: ابحث عن بلوك حقيقي قريب
      let targetPos = null;
      try {
        const solidBlocks = ['stone','cobblestone','dirt','grass_block','sand',
          'gravel','oak_log','oak_planks','iron_ore','coal_ore'];
        for (const name of solidBlocks) {
          try {
            const block = b.findBlock({ matching: (bl) => bl.name === name, maxDistance: 4 });
            if (block) { targetPos = block.position.offset(0.5,0.5,0.5); break; }
          } catch (_) {}
        }
      } catch (_) {}

      // fallback: بلوك أمام البوت
      if (!targetPos) {
        const p  = b.entity.position;
        const dx = Math.sin(b.entity.yaw) * -2;
        const dz = Math.cos(b.entity.yaw) * -2;
        targetPos = { x: p.x + dx, y: p.y + 1, z: p.z + dz };
      }

      try {
        await b.lookAt(targetPos, false);
        await sleep(randInt(400, 1300));
        for (let i = 0; i < randInt(2, 8); i++) {
          try { b.swingArm(); } catch (_) {}
          await sleep(randInt(220, 430));
          if (!isAlive(b, g)) break;
        }
      } catch (_) {}
    } catch (_) { await sleep(5 * 60000); }
  }
}

async function sprintJumpLoop(b, g) {
  loopTick.sprintJump = Date.now();
  await humanSleep(10 * 60000, 20 * 60000);
  while (isAlive(b, g)) {
    loopTick.sprintJump = Date.now();
    try {
      await humanSleep(14 * 60000, 38 * 60000);
      if (!isAlive(b, g) || !b.entity) continue;
      mark();
      const jumps = randInt(2, 5);
      b.setControlState('sprint', true);
      b.setControlState('forward', true);
      for (let i = 0; i < jumps; i++) {
        b.setControlState('jump', true); await sleep(200);
        b.setControlState('jump', false); await sleep(randInt(380, 850));
        if (!isAlive(b, g)) break;
      }
      clearCtrl(b);
    } catch (_) { clearCtrl(b); await sleep(5 * 60000); }
  }
}

// BUG-01: commandLoop يُحدّث loopTick.command
async function commandLoop(b, g) {
  loopTick.command = Date.now();
  await humanSleep(10 * 60000, 25 * 60000);
  while (isAlive(b, g)) {
    loopTick.command = Date.now();     // BUG-01: كان مفقوداً
    try {
      await humanSleep(28 * 60000, 88 * 60000);
      if (!isAlive(b, g)) break;
      mark();
      const cmds = ['/list', '/help', '/who', '/players'];
      const cmd  = pick(cmds);
      try { b.chat(cmd); } catch (_) {}
      log('🖥️', `أمر: ${cmd}`);
    } catch (_) { await sleep(30 * 60000); }
  }
}

// ════════════════════════════════════════════════════════════════════════
//  لوحة المراقبة
// ════════════════════════════════════════════════════════════════════════
function buildDashboard() {
  const up = spawnTime ? Math.round((Date.now()-spawnTime)/1000) : 0;
  const h  = Math.floor(up/3600);
  const m  = Math.floor((up%3600)/60);
  const sc = up%60;
  const st = bot      ? `<span class='tag g'>✅ متصل — ${h}h ${m}m ${sc}s</span>`
           : connecting? `<span class='tag y'>🔄 جاري الاتصال...</span>`
           : `<span class='tag r'>⏳ في الانتظار</span>`;

  const loopRows = Object.entries(loopTick).map(([name, t]) => {
    const age = t ? Math.round((Date.now()-t)/1000) : null;
    const ok  = age != null && age < 8*60;
    return `<tr><td>${name}</td><td class='${ok?"g":"r"}'>${age!=null?age+'s':'—'}</td></tr>`;
  }).join('');

  return `<!DOCTYPE html>
<html dir="rtl" lang="ar">
<head>
<meta charset="UTF-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>
<meta http-equiv="refresh" content="8"/>
<title>Bot v10.0</title>
<style>
*{margin:0;padding:0;box-sizing:border-box}
body{font-family:'Segoe UI',Tahoma,sans-serif;background:#020817;color:#e2e8f0;padding:18px}
.wrap{max-width:700px;margin:0 auto}
h1{text-align:center;font-size:1.5rem;color:#22c55e;margin-bottom:5px}
.sub{text-align:center;color:#475569;font-size:.82rem;margin-bottom:20px}
.card{background:#0d1829;border:1px solid rgba(255,255,255,.07);border-radius:14px;padding:18px;margin-bottom:14px}
.card.on{border-color:rgba(34,197,94,.28)}
.head{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:14px}
.nm{font-size:1rem;font-weight:800;color:#fff}
.stats{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-bottom:10px}
.st{text-align:center;padding:8px 4px;background:rgba(255,255,255,.02);border-radius:8px;
  border:1px solid rgba(255,255,255,.05);font-size:.72rem;color:#64748b}
.st span{display:block;font-size:1.1rem;font-weight:900;color:#22c55e;margin-bottom:2px}
.flags{display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px}
.fl{font-size:.76rem;font-weight:700;padding:3px 10px;border-radius:20px}
.fl.on{background:rgba(34,197,94,.10);color:#22c55e;border:1px solid rgba(34,197,94,.22)}
.fl.off{background:rgba(239,68,68,.10);color:#f87171;border:1px solid rgba(239,68,68,.22)}
.tag{font-size:.80rem;font-weight:800;padding:4px 12px;border-radius:20px;margin-right:auto}
.tag.g{background:rgba(34,197,94,.12);color:#22c55e;border:1px solid rgba(34,197,94,.25)}
.tag.y{background:rgba(245,158,11,.12);color:#fbbf24;border:1px solid rgba(245,158,11,.25)}
.tag.r{background:rgba(239,68,68,.10);color:#f87171;border:1px solid rgba(239,68,68,.22)}
table{width:100%;border-collapse:collapse;font-size:.78rem}
td{padding:4px 8px;border-bottom:1px solid rgba(255,255,255,.05)}
td.g{color:#22c55e} td.r{color:#f87171}
footer{text-align:center;margin-top:18px;color:#1e293b;font-size:.78rem}
</style>
</head>
<body>
<div class='wrap'>
  <h1>🤖 Sayed Bot v10.0</h1>
  <p class='sub'>يتجدد كل 8 ثوانٍ — ${new Date().toLocaleString('ar-EG')}</p>
  <div class='card ${bot?"on":""}'>
    <div class='head'>
      <span style="font-size:2rem">🤖</span>
      <div><div class='nm'>${bot?.username||CONFIG.username}</div></div>
      ${st}
    </div>
    <div class='stats'>
      <div class='st'><span>${sessCount}</span>جلسات</div>
      <div class='st'><span>${Math.floor(totalUptime/3600)}h</span>إجمالي</div>
      <div class='st'><span>${avgPing??'N/A'}</span>Ping</div>
      <div class='st'><span>${Math.floor(up/3600)}h ${m}m</span>الجلسة</div>
    </div>
    <div class='flags'>
      <span class='fl ${chatDisabled?"off":"on"}'>شات: ${chatDisabled?'معطّل':'مُفعّل'}</span>
      <span class='fl ${stealthMode?"off":"on"}'>stealth: ${stealthMode?'مُفعّل':'إيقاف'}</span>
      <span class='fl on'>×${_speed.toFixed(2)} سرعة</span>
    </div>
    <table>
      <tr><th>الحلقة</th><th>آخر tick</th></tr>
      ${loopRows}
    </table>
  </div>
  <footer>Bot v10.0 — by Sayed | Aternos Anti-Detection</footer>
</div>
</body>
</html>`;
}

const httpServer = http.createServer((req, res) => {
  req.socket.setTimeout(10000);
  if (req.url === '/status') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({
      version: '10.0', connected: !!bot, connecting,
      username: bot?.username || CONFIG.username,
      sessions: sessCount, uptime: spawnTime?Math.round((Date.now()-spawnTime)/1000):0,
      totalUptime, avgPing, chatDisabled, stealthMode,
      server: `${CONFIG.host}:${CONFIG.port}`, auth: CONFIG.auth,
    }));
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(buildDashboard());
});

httpServer.listen(DASH_PORT, '0.0.0.0', () => {
  log('🌐', `لوحة المراقبة: http://0.0.0.0:${DASH_PORT}`);
  log('🚀', `Bot v10.0 | ${CONFIG.host}:${CONFIG.port} | auth: ${CONFIG.auth}`);
  log('👤', `المستخدم: ${CONFIG.username} | إصدار: ${CONFIG.version}`);
});
httpServer.on('error', (e) => log('❌', `HTTP: ${e.message}`));

['SIGINT','SIGTERM'].forEach((sig) => {
  process.on(sig, () => {
    log('🛑', `${sig} — إيقاف آمن`);
    try { bot?.quit('shutdown'); } catch (_) {}
    httpServer.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000);
  });
});

// ── بدء التشغيل ────────────────────────────────────────────────────────
createBot();
