'use strict';
try { require('dotenv').config(); } catch (_) {}

/**
 * ╔══════════════════════════════════════════════════════════════════════════╗
 *  Sayed's Bot TEAM — النسخة 10.0 | نظام 3 بوتات منسّقة
 * ╠══════════════════════════════════════════════════════════════════════════╣
 *  v10.0 — ريرايت كامل + تدقيق شامل:
 *
 *  STAB-01: معالجة EPIPE/ETIMEDOUT/ECONNRESET على مستوى العملية والـ socket
 *  STAB-02: تتبع loopTicks لكل حلقة → watchdog انتقائي دقيق
 *  STAB-03: تنظيف كامل لكل المؤقتات عند الانقطاع (لا تسريبات)
 *  STAB-04: backoff أسّي صحيح يُصفَّر بعد نجاح الاتصال
 *  STAB-05: حماية ضد التوصيل المزدوج في TeamCoordinator
 *  STAB-06: connTimer يُلغى صح في جميع مسارات الخروج
 *  STAB-07: selfHeal loop — تُعيد أي حلقة توقفت أكثر من 8 دقائق
 *
 *  ANTI-01: version ثابتة (1.20.4) — لا auto-ping يسبب EPIPE
 *  ANTI-02: hideErrors:true — لا أخطاء تُطبع تُساعد في كشف البوت
 *  ANTI-03: chatLock مشترك — بوت واحد يكتب في نفس الوقت
 *  ANTI-04: تتبع موضوع الشات — البوتات تتحدث عن نفس الشيء أحياناً
 *  ANTI-05: محاكاة تفاعل حقيقي مع بلوكات قريبة (findBlock)
 *  ANTI-06: شخصيات 3 بوتات محسّنة مع سلوك مميّز لكل منها
 *  ANTI-07: فوارق دخول عشوائية حقيقية (B1 الآن، B2 +2-4m، B3 +4-8m)
 *  ANTI-08: ضمان overlap قبل أي مغادرة + رسالة وداع طبيعية
 *  ANTI-09: بصمة سرعة + تردد شات مختلفة كل جلسة
 *  ANTI-10: AFK return simulation عند كل دخول
 *
 *  BUG-01: إصلاح handleChat يُرسل رسالة مختلفة عمّا يُسجّل
 *  BUG-02: إصلاح chatLoop initDelay يضرب بدل يقسم chatFreq
 *  BUG-03: إصلاح personalityLoop miner يحفر في نفس موقع البوت
 *  BUG-04: إصلاح coordinator restart يتجاوز scheduleReconnect
 *  BUG-05: إصلاح bot.on('error') بعد removeAllListeners يتسبب في crash
 *  BUG-06: إصلاح blockInteractLoop لا يتحقق من وجود البلوك
 *  BUG-07: إصلاح regex كشف البوت يطابق كلمات جزئية
 * ╚══════════════════════════════════════════════════════════════════════════╝
 */

process.setMaxListeners(0);

// ════════════════════════════════════════════════════════════════════════════
//  STAB-01: معالجة الأخطاء غير المتوقعة على مستوى العملية
// ════════════════════════════════════════════════════════════════════════════
process.on('uncaughtException', (err) => {
  const c = err.code || err.message || '';
  if (/EPIPE|ETIMEDOUT|ECONNRESET|ECONNREFUSED|EHOSTUNREACH/.test(c)) return;
  console.error('[SYS] ❌ uncaughtException:', err.message);
  console.error(err.stack);
});

process.on('unhandledRejection', (reason) => {
  const m = String(reason?.message || reason || '');
  if (/EPIPE|ETIMEDOUT|ECONNRESET|ECONNREFUSED|EHOSTUNREACH/.test(m)) return;
  console.error('[SYS] ❌ unhandledRejection:', m);
});

const mineflayer  = require('mineflayer');
const { pathfinder, Movements, goals } = require('mineflayer-pathfinder');
const dns  = require('dns');
const http = require('http');
const net  = require('net');

// ════════════════════════════════════════════════════════════════════════════
//  إعدادات السيرفر
// ════════════════════════════════════════════════════════════════════════════
const SERVER = {
  host:                 process.env.MC_HOST    || 'sayeddddd.aternos.me',
  port:                 parseInt(process.env.MC_PORT || '33236', 10),
  version:              process.env.MC_VERSION || '1.20.4',   // ANTI-01
  disableChatSigning:   true,
  checkTimeoutInterval: 180000,
  hideErrors:           true,                                 // ANTI-02
};

const USE_MS_AUTH = !!(process.env.MC_EMAIL && process.env.MC_PASSWORD);
const DASH_PORT   = parseInt(process.env.PORT || '7860', 10);

// توقيت الدخول (ثوانٍ)
const STAGGER_MIN = parseInt(process.env.BOT_STAGGER_MIN || '120', 10) * 1000;
const STAGGER_MAX = parseInt(process.env.BOT_STAGGER_MAX || '240', 10) * 1000;

// ════════════════════════════════════════════════════════════════════════════
//  تعريف الفريق
// ════════════════════════════════════════════════════════════════════════════
const TEAM_CONFIG = [
  {
    id:          0,
    label:       'حفّار',
    emoji:       '⛏️',
    username:    process.env.BOT1_NAME || 'Alex_miner26',
    personality: 'miner',
    sessionMinH: parseFloat(process.env.BOT1_SESSION_MIN || '4'),
    sessionMaxH: parseFloat(process.env.BOT1_SESSION_MAX || '8'),
    breakMinM:   parseInt(process.env.BOT1_BREAK_MIN || '20', 10),
    breakMaxM:   parseInt(process.env.BOT1_BREAK_MAX || '60', 10),
    chatStyle: [
      'mining rn', 'digging deep', 'found iron!', 'caves are scary lol',
      'lost my pickaxe lmao', 'y-58 gang', 'anyone got food',
      'strip mining is the way', 'diamonds!!', 'just found a huge cave',
      'so many zombies down here', 'need torches', 'lava everywhere omg',
      'found ancient debris??', 'this mine goes forever',
      'got 32 iron from one vein', 'ran into a ravine bro',
      'skeleton almost killed me ngl', 'finally found coal',
    ],
    topicKeywords: ['mine', 'dig', 'iron', 'coal', 'diamond', 'cave', 'y-58'],
  },
  {
    id:          1,
    label:       'بنّاء',
    emoji:       '🏗️',
    username:    process.env.BOT2_NAME || 'Steve_builder',
    personality: 'builder',
    sessionMinH: parseFloat(process.env.BOT2_SESSION_MIN || '5'),
    sessionMaxH: parseFloat(process.env.BOT2_SESSION_MAX || '9'),
    breakMinM:   parseInt(process.env.BOT2_BREAK_MIN || '25', 10),
    breakMaxM:   parseInt(process.env.BOT2_BREAK_MAX || '70', 10),
    chatStyle: [
      'building my house', 'need more wood lol', 'anyone got stone?',
      'this base is gonna be huge', 'building a tower rn',
      'ran out of glass', 'working on my farm',
      'making a redstone contraption', 'almost done with the roof',
      'can i build near spawn?', 'need sand for glass',
      'my build looks sick ngl', 'adding a second floor',
      'building an underwater base', 'who took my wood??',
      'the walls are finally done', 'adding windows now',
      'need more cobblestone', 'anyone selling wood?',
    ],
    topicKeywords: ['build', 'wood', 'stone', 'house', 'base', 'farm', 'glass'],
  },
  {
    id:          2,
    label:       'مستكشف',
    emoji:       '🗺️',
    username:    process.env.BOT3_NAME || 'NightExplorer',
    personality: 'explorer',
    sessionMinH: parseFloat(process.env.BOT3_SESSION_MIN || '5'),
    sessionMaxH: parseFloat(process.env.BOT3_SESSION_MAX || '10'),
    breakMinM:   parseInt(process.env.BOT3_BREAK_MIN || '30', 10),
    breakMaxM:   parseInt(process.env.BOT3_BREAK_MAX || '90', 10),
    chatStyle: [
      'exploring the map', 'found a village!', 'this biome is sick',
      'so far from spawn lol', 'found a jungle temple',
      'ocean monument??', 'this map is huge bro',
      'found a desert pyramid', 'nether portal broken lol',
      'anyone know coords to spawn', 'found a mushroom island',
      'pillager outpost rn', 'stronghold somewhere near here',
      'found end portal!', 'so many biomes to explore',
      'this biome has so many trees', 'found an igloo bro',
      'mesa biome is fire ngl', 'anyone been to the end?',
    ],
    topicKeywords: ['explore', 'village', 'biome', 'temple', 'coords', 'far', 'map'],
  },
];

const TEAM_NAMES = TEAM_CONFIG.map((c) => c.username.toLowerCase());

// ════════════════════════════════════════════════════════════════════════════
//  بنك الشات الموسّع
// ════════════════════════════════════════════════════════════════════════════
const GENERAL_CHAT = [
  'hey', 'hi', 'yo', 'lol', 'gg', 'bruh', 'fr?', 'nice', 'wow',
  'lag...', 'anyone here?', 'back', 'had to eat', 'one sec',
  'lmao', 'rip', 'this server is chill', 'bro fr',
  'nah im good', 'brb', 'ok back', 'just got on',
  'anyone online?', 'whats up guys', 'just chilling',
  'omg ping is terrible', 'ok im back', 'that was close lol',
  'bro the mobs are everywhere', 'good server tho ngl',
];

const SMART_REPLIES = {
  greet:   ['hey!', 'hi', 'yo', 'hello', 'wassup', 'sup'],
  how:     ['good', 'fine lol', 'alright', 'pretty good', 'chilling', 'not bad'],
  // BUG-07: regex محسّن يمنع مطابقة كلمات جزئية مثل "robot"
  bot:     ['no lol', 'im human', 'bruh im not a bot', 'what?? no', 'tf u mean',
            'bro i wish lol', 'nah im real', 'lmao what', 'definitely not'],
  afk:     ['nah im here', 'just busy', 'im good', 'not afk bro', 'still here'],
  bye:     ['bye', 'later', 'cya', 'see ya', 'peace', 'take care'],
  lag:     ['yeah bad rn', 'same lol', 'terrible lag', 'fr ping is rough', 'same bro'],
  diamond: ['y-58', 'cave mining', 'strip mine works', 'deepslate area', 'try y-12 in caves'],
  yes:     ['yeah', 'yep', 'sure', 'facts', 'true', 'yup'],
  no:      ['nah', 'nope', 'idk', 'maybe not', 'prob not'],
  help:    ['idk sry', 'ask admin', 'check discord', 'no idea', 'google it lol'],
  tp:      ['sure', 'nah im busy', 'where u at', 'ok tp me', 'maybe later'],
  trade:   ['whatchu got', 'sure why not', 'nah im good', 'maybe later'],
};

// ANTI-04: ردود بين البوتات تتابع الموضوع
const TEAM_TOPIC_REPLIES = {
  miner: [
    'found anything good?', 'how deep are you', 'caves are wild today',
    'i got some extra iron if u need', 'watch out for lava down there',
    'did you find diamonds yet', 'strip mining really works huh',
  ],
  builder: [
    'nice build bro', 'what are you making', 'need any materials?',
    'that sounds cool', 'send me the coords when done',
    'how big is the base gonna be', 'need wood? i can get some',
  ],
  explorer: [
    'how far from spawn are you', 'find anything good?', 'thats far lol',
    'what biome', 'send coords if u find good stuff',
    'any villages nearby?', 'did you map the area?',
  ],
  generic: ['lol yeah', 'true', 'fr', 'gg', 'haha', 'nice', 'real', 'facts', 'ikr'],
};

// ════════════════════════════════════════════════════════════════════════════
//  أدوات مساعدة
// ════════════════════════════════════════════════════════════════════════════
const sleep     = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));
const randInt   = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;
const randFloat = (min, max) => Math.random() * (max - min) + min;
const pick      = (arr) => arr[Math.floor(Math.random() * arr.length)];

function log(slotId, emoji, msg) {
  const ts    = new Date().toISOString().replace('T', ' ').slice(0, 19);
  const label = slotId !== null ? `[B${slotId + 1}]` : '[SYS]';
  console.log(`[${ts}] ${label} ${emoji}  ${msg}`);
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
    await sleep(2000);
    elapsed += 2000;
    if (Math.random() < 0.12) await sleep(randInt(60, 240));
  }
  await sleep(Math.max(0, ms - elapsed));
}

// ANTI-09: محاكاة الكتابة البشرية
async function typeMessage(bot, message) {
  if (!bot || !message) return;
  const perChar = randInt(35, 90);
  await sleep(perChar * message.length + randInt(80, 300));
  try { bot.chat(message); } catch (_) {}
}

function resolveDns(hostname) {
  if (net.isIP(hostname)) return Promise.resolve(hostname);
  return new Promise((resolve) => {
    dns.lookup(hostname, { family: 4 }, (err, addr) => resolve(err ? hostname : addr));
  });
}

// ════════════════════════════════════════════════════════════════════════════
//  ANTI-03: قفل الشات المشترك (منع تحدث بوتين في نفس الوقت)
// ════════════════════════════════════════════════════════════════════════════
const teamChatState = {
  locked:      false,
  lastSpeaker: null,
  lastTopic:   null,
  lock(id)    { this.locked = true;  this.lastSpeaker = id; setTimeout(() => { this.locked = false; }, 3000); },
  tryLock(id) { if (this.locked && this.lastSpeaker !== id) return false; this.lock(id); return true; },
};

// ════════════════════════════════════════════════════════════════════════════
//  BotSlot — بوت واحد من الثلاثة
// ════════════════════════════════════════════════════════════════════════════
class BotSlot {
  constructor(cfg, coord) {
    this.cfg         = cfg;
    this.coord       = coord;
    this.bot         = null;
    this.connecting  = false;
    this.eating      = false;
    this.spawnTime   = null;
    this.lastAct     = null;
    this.reconnDelay = 15000;
    this.reconnTimer = null;   // مؤقت إعادة الاتصال بعد انقطاع
    this.sessTimer   = null;   // مؤقت نهاية الجلسة
    this.connTimer   = null;   // مؤقت timeout الاتصال
    this.watchTimer  = null;   // watchdog (setInterval)
    this.healTimer   = null;   // selfHeal (setInterval) — STAB-07
    this.gen         = 0;
    this.kickHistory = [];
    this.chatOff     = false;
    this.stealth     = false;
    this.stealthIdx  = 0;
    this.sessCount   = 0;
    this.totalUptime = 0;
    this.avgPing     = null;
    this._pingHist   = [];
    this._lastPingT  = null;
    this._speed      = 1.0;   // ANTI-09: بصمة السرعة
    this._chatFreq   = 1.0;   // ANTI-09: بصمة تردد الشات
    // STAB-02: تتبع آخر tick لكل حلقة
    this._loopTick   = {};
    this._stealthNames = [
      `${cfg.username}_2`, `${cfg.username}_alt`,
      `Player${randInt(1000,9999)}`, `User${randInt(100,999)}`,
      `Guest${randInt(10,99)}`,  `Craft${randInt(100,999)}`,
      `MineUser${randInt(10,99)}`,
    ];
  }

  // ── مساعدات أساسية ──────────────────────────────────────────────────────
  mark()          { this.lastAct = Date.now(); }
  alive(bot, gen) { return this.bot === bot && this.gen === gen && !!bot?.entity; }
  clearCtrl()     {
    for (const s of ['forward','back','left','right','jump','sprint','sneak'])
      try { this.bot?.setControlState(s, false); } catch (_) {}
  }
  getUser() {
    if (!this.stealth) return this.cfg.username;
    return this._stealthNames[this.stealthIdx++ % this._stealthNames.length];
  }

  // ── تحليل سبب الطرد ─────────────────────────────────────────────────────
  analyzeKick(raw) {
    let text = raw || '';
    try { const p = JSON.parse(raw); text = p.text || p.translate || raw; } catch (_) {}
    const lo = text.toLowerCase();

    const isBan  = /\bbanned\b|ip.?ban|suspended/.test(lo);
    const isStop = /server.*stop|shutdown|restart|closing/.test(lo);
    const isFull = /server is full|no slot/.test(lo);
    // BUG-07: \b يمنع مطابقة "robot" أو "combat"
    const isBot  = /\bbot\b|automated|captcha|verification|suspicious|\bdetected\b|\bhuman\b/.test(lo);
    const isSess = /logged in from|already connected|duplicate|another location/.test(lo);
    const isSpam = /\bspam\b|too many|rate.?limit/.test(lo);

    let delay = null;
    if (isBan)  delay = 7 * 60000 + randInt(0, 120000);
    if (isStop) delay = randInt(50000, 90000);
    if (isFull) delay = randInt(90000, 180000);
    if (isSess) delay = randInt(5 * 60000, 8 * 60000);
    if (isSpam) delay = randInt(3 * 60000, 5 * 60000);
    if (isBot) {
      this.chatOff = true;
      this.stealth = true;
      delay = 35 * 60000 + randInt(0, 15 * 60000);
      log(this.cfg.id, '🛡️', `كشف بوت → stealth + صمت ${Math.round(delay/60000)}m`);
    }

    const now = Date.now();
    this.kickHistory.push({ time: now, bad: isBan || isBot });
    this.kickHistory = this.kickHistory.filter((k) => now - k.time < 30 * 60000);
    if (this.kickHistory.filter((k) => k.bad).length >= 3) {
      this.chatOff = true;
      this.stealth = true;
      delay = Math.max(delay || 0, 45 * 60000);
    }
    return { isBan, isStop, isFull, isBot, isSess, isSpam, text, delay };
  }

  // ── جدولة نهاية الجلسة (Session Cycle) ──────────────────────────────────
  scheduleSession() {
    if (this.sessTimer) { clearTimeout(this.sessTimer); this.sessTimer = null; }
    const dur = randInt(
      Math.round(this.cfg.sessionMinH * 3600000),
      Math.round(this.cfg.sessionMaxH * 3600000),
    );
    const brk = randInt(this.cfg.breakMinM * 60000, this.cfg.breakMaxM * 60000);
    log(this.cfg.id, '📅', `جلسة #${this.sessCount+1} | مدة: ${(dur/3600000).toFixed(1)}h | غياب: ${Math.round(brk/60000)}m`);

    this.sessTimer = setTimeout(async () => {
      this.sessTimer = null;
      if (!this.bot) return;

      // ANTI-08: تأكد أن بوتاً آخر متصل قبل المغادرة
      if (!this.coord.canLeave(this.cfg.id)) {
        log(this.cfg.id, '⏸️', 'تأجيل الغياب — لا يوجد بوت آخر متصل');
        this.sessTimer = setTimeout(() => { this.sessTimer = null; this.scheduleSession(); },
          randInt(30 * 60000, 60 * 60000));
        return;
      }

      // انتظر حتى يتأكد اتصال بوت آخر (overlap حقيقي)
      let w = 0;
      while (this.coord.count() < 2 && w < 45000) { await sleep(3000); w += 3000; }

      this.sessCount++;
      const up = this.spawnTime ? Math.round((Date.now() - this.spawnTime) / 1000) : 0;
      this.totalUptime += up;
      log(this.cfg.id, '🌙', `نهاية جلسة #${this.sessCount} (${Math.floor(up/3600)}h) → غياب ${Math.round(brk/60000)}m`);

      // ANTI-08: رسالة وداع طبيعية
      if (!this.chatOff && Math.random() < 0.65) {
        const byes = ['brb', 'gotta go', 'back later', 'afk for a bit', 'bbl', 'gtg', 'one sec'];
        try { await typeMessage(this.bot, pick(byes)); await sleep(randInt(2000,4000)); } catch (_) {}
      }

      try { this.bot.quit('session_cycle'); } catch (_) {}

      // STAB-03: sessTimer !== reconnTimer — لا تعارض
      this.reconnTimer = setTimeout(() => {
        this.reconnTimer = null;
        log(this.cfg.id, '☀️', `عودة بعد ${Math.round(brk/60000)}m`);
        this.connect();
      }, brk);
    }, dur);
  }

  // ── إنشاء الاتصال ────────────────────────────────────────────────────────
  async connect() {
    if (this.connecting || this.bot) return;
    this.connecting = true;

    // ANTI-09: بصمة جلسة جديدة
    this._speed    = randFloat(0.75, 1.25);
    this._chatFreq = randFloat(0.80, 1.30);
    this._loopTick = {};

    const user = this.getUser();
    const host = await resolveDns(SERVER.host);
    log(this.cfg.id, '🔄', `اتصال | user: ${user} | speed: ${this._speed.toFixed(2)}`);

    // STAB-06: إلغاء أي connTimer سابق
    if (this.connTimer) { clearTimeout(this.connTimer); this.connTimer = null; }
    let bot = null;

    this.connTimer = setTimeout(() => {
      this.connTimer  = null;
      this.connecting = false;
      log(this.cfg.id, '⏱️', 'مهلة الاتصال انتهت');
      if (bot) { try { bot.end(); } catch (_) {} }
      this.scheduleReconnect();
    }, 40000);

    try {
      bot = mineflayer.createBot({ ...SERVER, host, username: user,
        auth: USE_MS_AUTH ? 'microsoft' : 'offline' });
    } catch (err) {
      clearTimeout(this.connTimer); this.connTimer = null;
      this.connecting = false;
      log(this.cfg.id, '🚨', `createBot فشل: ${err.message}`);
      this.scheduleReconnect();
      return;
    }

    // STAB-01: معالج خطأ Socket مباشرة لمنع crash قبل spawn
    try {
      bot._client.socket.on('error', (err) => {
        const c = err.code || '';
        if (/EPIPE|ECONNRESET|ETIMEDOUT|ECONNREFUSED|EHOSTUNREACH/.test(c)) return;
        log(this.cfg.id, '⚠️', `socket: ${err.message}`);
      });
      bot._client.socket.setKeepAlive(true, 30000);
    } catch (_) {}

    // قياس latency
    try {
      bot._client.on('keep_alive', () => {
        const now = Date.now();
        if (this._lastPingT) {
          const lat = now - this._lastPingT;
          this._pingHist.push(lat);
          if (this._pingHist.length > 12) this._pingHist.shift();
          this.avgPing = Math.round(this._pingHist.reduce((a,b)=>a+b,0)/this._pingHist.length);
        }
        this._lastPingT = now;
      });
    } catch (_) {}

    bot.loadPlugin(pathfinder);

    bot.once('spawn', () => {
      // BUG-FIX: wrap entire spawn handler to prevent uncaughtException killing loops
      try {
        clearTimeout(this.connTimer); this.connTimer = null;
        this.bot       = bot;
        this.connecting= false;
        this.spawnTime = Date.now();
        this.lastAct   = Date.now();
        // STAB-04: تصفير backoff
        this.reconnDelay = 15000;
        this.gen++;
        const gen = this.gen;

        // إعادة الوضع الطبيعي بعد 5 دقائق
        setTimeout(() => {
          if (this.bot !== bot) return;
          if (this.chatOff) { this.chatOff = false; log(this.cfg.id,'✅','شات مُعاد'); }
          if (this.stealth) { this.stealth  = false; log(this.cfg.id,'✅','stealth أُلغي'); }
          this.kickHistory = [];
        }, 5 * 60000);

        log(this.cfg.id, '🎉', `${this.cfg.emoji} ${this.cfg.label} تجسّد | v:${bot.version} | auth:${USE_MS_AUTH ? 'microsoft' : 'offline'}`);

        // pathfinder
        try {
          const mcData = require('minecraft-data')(bot.version);
          const moves  = new Movements(bot, mcData);
          moves.allowSprinting = true;
          moves.canDig         = false;
          bot.pathfinder.setMovements(moves);
        } catch (e) { log(this.cfg.id, '⚠️', `pathfinder: ${e.message}`); }

        this.coord.onConnect(this.cfg.id);
        this.scheduleSession();
        this.startWatchdog(bot, gen);
        this.startSelfHeal(bot, gen);

        // ANTI-10: محاكاة لاعب يعود من AFK
        setTimeout(async () => {
          if (!this.alive(bot, gen) || this.chatOff) return;
          await sleep(randInt(3000, 8000));
          if (!this.alive(bot, gen) || this.chatOff) return;
          const msgs = ['back','ok im on','just got on','sup guys','hey','what did i miss lol'];
          await typeMessage(bot, pick(msgs));
        }, randInt(10000, 22000));

        this.runAllLoops(bot, gen);
      } catch (spawnErr) {
        log(this.cfg.id, '🚨', `spawn handler خطأ: ${spawnErr.message}`);
        // نحاول نشغّل الحلقات حتى لو في خطأ جزئي
        try { this.runAllLoops(bot, this.gen); } catch (_) {}
      }
    });

    bot.on('health', () => {
      if (bot.food == null) return;
      if (bot.food < 6)       this.eatFood(bot, true);
      else if (bot.food < 14) this.eatFood(bot, false);
    });

    bot.on('chat', (sender, message) => {
      if (sender === bot.username) return;
      if (!this.chatOff) this.handleChat(sender, message, bot, this.gen);
    });

    bot.on('kicked', (reason) => {
      const a   = this.analyzeKick(reason);
      const tag = a.isBan?'BAN':a.isBot?'BOTDETECT':a.isStop?'STOP':a.isSess?'SESSION':a.isFull?'FULL':'KICK';
      log(this.cfg.id, '🚫', `[${tag}] ${a.text.slice(0,100)}`);
      if (a.delay) this.reconnDelay = a.delay;
    });

    // BUG-05: error listener أولاً فقط — end سيتولى الباقي
    bot.on('error', (err) => {
      const c = err.code || '';
      if (/EPIPE|ECONNRESET|ETIMEDOUT|ECONNREFUSED/.test(c)) return;
      log(this.cfg.id, '❌', err.message);
    });

    bot.on('end', (reason) => {
      // STAB-03: تنظيف كل المؤقتات
      if (this.connTimer)   { clearTimeout(this.connTimer);    this.connTimer  = null; }
      if (this.sessTimer)   { clearTimeout(this.sessTimer);    this.sessTimer  = null; }
      if (this.watchTimer)  { clearInterval(this.watchTimer);  this.watchTimer = null; }
      if (this.healTimer)   { clearInterval(this.healTimer);   this.healTimer  = null; }

      this.clearCtrl();
      try { bot.pathfinder.setGoal(null); } catch (_) {}
      try { bot.removeAllListeners(); }    catch (_) {}

      const up = this.spawnTime ? Math.round((Date.now()-this.spawnTime)/1000) : 0;
      log(this.cfg.id, '🔌', `انقطع (${reason}) — ${up}s`);

      this.coord.onDisconnect(this.cfg.id);
      this.bot       = null;
      this.connecting= false;
      this.eating    = false;
      this.spawnTime = null;
      this.lastAct   = null;
      this._lastPingT= null;
      this._loopTick = {};

      if (this.reconnTimer)         return;  // session_cycle جدول بالفعل
      if (reason === 'session_cycle') return;
      this.scheduleReconnect();
    });
  }

  // ── إعادة الاتصال بـ backoff أسّي ────────────────────────────────────────
  scheduleReconnect() {
    if (this.reconnTimer) return;
    const delay = Math.min(this.reconnDelay + randInt(0, 8000), 120000);
    log(this.cfg.id, '⏳', `إعادة اتصال بعد ${Math.round(delay/1000)}s`);
    this.reconnTimer = setTimeout(() => {
      this.reconnTimer  = null;
      this.reconnDelay  = Math.min(this.reconnDelay * 1.5, 120000);
      this.connect();
    }, delay);
  }

  // ── Watchdog (STAB-02: مراقبة loopTick) ──────────────────────────────────
  startWatchdog(bot, gen) {
    if (this.watchTimer) { clearInterval(this.watchTimer); this.watchTimer = null; }
    this.watchTimer = setInterval(() => {
      if (!this.bot || this.gen !== gen) {
        clearInterval(this.watchTimer); this.watchTimer = null; return;
      }
      const idle = Date.now() - (this.lastAct || Date.now());
      if (idle > 6 * 60000) {
        log(this.cfg.id, '🐕', `Watchdog: خمول ${Math.round(idle/1000)}s → إعادة تشغيل الحلقات`);
        this.lastAct = Date.now();
        this.gen++;
        this.runAllLoops(bot, this.gen);
      }
    }, 3 * 60000);
  }

  // ── STAB-07: Self-heal loop — تعيد حلقة توقفت أكثر من 8 دقائق ────────
  startSelfHeal(bot, gen) {
    if (this.healTimer) { clearInterval(this.healTimer); this.healTimer = null; }
    this.healTimer = setInterval(() => {
      if (!this.bot || this.gen !== gen) {
        clearInterval(this.healTimer); this.healTimer = null; return;
      }
      const thr = Date.now() - 8 * 60000;
      const t   = this._loopTick;
      if (!t.walk        || t.walk        < thr) this.walkLoop(bot, gen);
      if (!t.look        || t.look        < thr) this.lookLoop(bot, gen);
      if (!t.chat        || t.chat        < thr) this.chatLoop(bot, gen);
      if (!t.gesture     || t.gesture     < thr) this.gestureLoop(bot, gen);
      if (!t.antiAfk     || t.antiAfk    < thr) this.antiAfkLoop(bot, gen);
      if (!t.microAdj    || t.microAdj   < thr) this.microAdjLoop(bot, gen);
      if (!t.swing       || t.swing      < thr) this.swingLoop(bot, gen);
      if (!t.hotbar      || t.hotbar     < thr) this.hotbarLoop(bot, gen);
      if (!t.inventory   || t.inventory  < thr) this.inventoryLoop(bot, gen);
      if (!t.blockInt    || t.blockInt   < thr) this.blockInteractLoop(bot, gen);
      if (!t.sprintJump  || t.sprintJump < thr) this.sprintJumpLoop(bot, gen);
      if (!t.personality || t.personality< thr) this.personalityLoop(bot, gen);
    }, 4 * 60000);
  }

  // ── بدء جميع الحلقات ────────────────────────────────────────────────────
  runAllLoops(bot, gen) {
    this.walkLoop(bot, gen);
    this.lookLoop(bot, gen);
    this.chatLoop(bot, gen);
    this.gestureLoop(bot, gen);
    this.antiAfkLoop(bot, gen);
    this.microAdjLoop(bot, gen);
    this.swingLoop(bot, gen);
    this.hotbarLoop(bot, gen);
    this.inventoryLoop(bot, gen);
    this.blockInteractLoop(bot, gen);
    this.sprintJumpLoop(bot, gen);
    this.personalityLoop(bot, gen);
  }

  // ────────────────────────────────────────────────────────────────────────
  //  الحلقات
  // ────────────────────────────────────────────────────────────────────────

  // مشي عشوائي محسّن
  async walkLoop(bot, gen) {
    this._loopTick.walk = Date.now();
    while (this.alive(bot, gen)) {
      this._loopTick.walk = Date.now();
      try {
        const wait = Math.round(randInt(14000, 32000) / this._speed);
        await humanSleep(wait, wait + 5000);
        if (!this.alive(bot, gen)) break;
        this.mark();
        if (!bot.pathfinder || !bot.entity) { await sleep(5000); continue; }

        const pos  = bot.entity.position;
        const roll = Math.random();

        if (roll < 0.10) {
          // زحف
          bot.setControlState('sneak', true);
          bot.setControlState('forward', true);
          await sleep(randInt(1200, 3800));
          bot.setControlState('forward', false);
          bot.setControlState('sneak', false);

        } else if (roll < 0.20) {
          // تراجع ثم تقدم
          bot.setControlState('back', true);
          await sleep(randInt(350, 1200));
          bot.setControlState('back', false);
          await sleep(randInt(300, 600));
          bot.setControlState('forward', true);
          await sleep(randInt(700, 1800));
          bot.setControlState('forward', false);

        } else {
          // pathfinder ذكي مع توقف منتصف أحياناً
          const r   = Math.round(randInt(10, 25) * this._speed);
          const tx  = Math.floor(pos.x + randInt(-r, r));
          const tz  = Math.floor(pos.z + randInt(-r, r));
          const spr = Math.random() < 0.38;

          await sleep(randInt(600, 1600));
          if (!this.alive(bot, gen)) break;

          // توقف عشوائي في المنتصف
          if (Math.random() < 0.18) {
            bot.setControlState('forward', true);
            await sleep(randInt(300, 750));
            bot.setControlState('forward', false);
            await sleep(randInt(400, 1100));
            if (!this.alive(bot, gen)) break;
          }

          bot.setControlState('sprint', spr);
          bot.pathfinder.setGoal(new goals.GoalNear(tx, Math.floor(pos.y), tz, 1), true);
          const cancel = setTimeout(() => {
            try { bot.pathfinder.setGoal(null); bot.setControlState('sprint', false); } catch (_) {}
          }, 14000);
          await sleep(randInt(4000, 11000));
          clearTimeout(cancel);
          try { bot.pathfinder.setGoal(null); } catch (_) {}
          bot.setControlState('sprint', false);
        }
        this.clearCtrl();
      } catch (_) { this.clearCtrl(); await sleep(3000); }
    }
  }

  // نظر حول — يتتبع لاعبين حقيقيين
  async lookLoop(bot, gen) {
    this._loopTick.look = Date.now();
    while (this.alive(bot, gen)) {
      this._loopTick.look = Date.now();
      try {
        await humanSleep(3500, 10000);
        if (!this.alive(bot, gen) || !bot.entity) continue;
        this.mark();

        const nearby = Object.values(bot.players)
          .filter((p) => p.entity && p.username !== bot.username);

        if (nearby.length > 0 && Math.random() < 0.45) {
          const t = pick(nearby);
          if (t.entity) await bot.lookAt(t.entity.position.offset(0, 1.6, 0), false);
        } else {
          const yaw   = bot.entity.yaw   + randFloat(-1.4, 1.4);
          const pitch = Math.max(-0.65, Math.min(0.65,
            bot.entity.pitch + randFloat(-0.35, 0.35)));
          await bot.look(yaw, pitch, false);
        }
      } catch (_) { await sleep(3000); }
    }
  }

  // شات بشخصية + ANTI-03 قفل الشات
  async chatLoop(bot, gen) {
    this._loopTick.chat = Date.now();
    // BUG-02: / لا * لضبط التردد بشكل صحيح
    const init = Math.round(randInt(60000, 180000) / this._chatFreq);
    await sleep(init);
    while (this.alive(bot, gen)) {
      this._loopTick.chat = Date.now();
      try {
        const wait = Math.round(randInt(130000, 420000) / this._chatFreq);
        await humanSleep(wait, wait + 30000);
        if (!this.alive(bot, gen)) break;
        if (this.chatOff) { await sleep(30000); continue; }
        if (!teamChatState.tryLock(this.cfg.id)) {
          await sleep(randInt(8000, 20000)); continue;
        }
        this.mark();

        // 30% شخصية، 70% عام
        const msg = Math.random() < 0.30 ? pick(this.cfg.chatStyle) : pick(GENERAL_CHAT);
        await typeMessage(bot, msg);
        log(this.cfg.id, '💬', `← ${msg}`);

        // ANTI-04: تحديث الموضوع
        for (const kw of this.cfg.topicKeywords) {
          if (msg.toLowerCase().includes(kw)) { teamChatState.lastTopic = kw; break; }
        }
      } catch (_) { await sleep(10000); }
    }
  }

  // BUG-01: handleChat مُصلَح — يُرسل نفس الرسالة التي يختارها
  handleChat(sender, message, bot, gen) {
    const lo  = message.toLowerCase();
    const slo = sender.toLowerCase();

    // ردود على فريقنا (ANTI-04)
    if (TEAM_NAMES.includes(slo) && slo !== this.cfg.username.toLowerCase()) {
      if (Math.random() < 0.38 && !this.chatOff) {
        const senderCfg = TEAM_CONFIG.find((c) => c.username.toLowerCase() === slo);
        const p    = senderCfg?.personality || 'generic';
        const pool = TEAM_TOPIC_REPLIES[p] || TEAM_TOPIC_REPLIES.generic;
        const reply = pick(pool);  // BUG-01: نختار مرة واحدة فقط
        setTimeout(async () => {
          if (!this.alive(bot, gen) || this.chatOff) return;
          if (!teamChatState.tryLock(this.cfg.id)) return;
          await typeMessage(bot, reply);
          log(this.cfg.id, '💬', `[فريق→] ${reply}`);
        }, randInt(5000, 18000));
      }
      return;
    }

    // ردود ذكية على اللاعبين
    let pool = null;
    if (/hello|hi|hey|yo|sup|wassup|hola/.test(lo))                  pool = SMART_REPLIES.greet;
    else if (/how are|how r|whats up/.test(lo))                       pool = SMART_REPLIES.how;
    else if (/\bbot\b|are you.*\bbot\b|\bbot\b.*you|u a bot/.test(lo)) pool = SMART_REPLIES.bot;
    else if (/\bafk\b|sleeping|idle/.test(lo))                        pool = SMART_REPLIES.afk;
    else if (/bye|cya|later|goodbye|gotta go/.test(lo))               pool = SMART_REPLIES.bye;
    else if (/\blag\b|ping|fps/.test(lo))                             pool = SMART_REPLIES.lag;
    else if (/diamond|ore|mining/.test(lo))                           pool = SMART_REPLIES.diamond;
    else if (/^(yes|yeah|yep|yup|sure)\b/.test(lo))                  pool = SMART_REPLIES.yes;
    else if (/^(no|nah|nope)\b/.test(lo))                            pool = SMART_REPLIES.no;
    else if (/help|how do|how to/.test(lo))                           pool = SMART_REPLIES.help;
    else if (/\btp\b|teleport/.test(lo))                              pool = SMART_REPLIES.tp;
    else if (/trade|sell|buy|shop/.test(lo))                          pool = SMART_REPLIES.trade;

    if (pool && Math.random() < 0.42) {
      const reply = pick(pool);  // BUG-01: اختيار واحد
      setTimeout(async () => {
        if (!this.alive(bot, gen) || this.chatOff) return;
        if (!teamChatState.tryLock(this.cfg.id)) return;
        await typeMessage(bot, reply);
      }, randInt(3500, 14000));
      return;
    }
    if (Math.random() < 0.07) {
      const reply = pick(['lol', 'haha', 'fr', 'gg', 'ikr', 'nice']);
      setTimeout(async () => {
        if (!this.alive(bot, gen) || this.chatOff) return;
        if (!teamChatState.tryLock(this.cfg.id)) return;
        await typeMessage(bot, reply);
      }, randInt(4000, 12000));
    }
  }

  // إيماءات
  async gestureLoop(bot, gen) {
    this._loopTick.gesture = Date.now();
    while (this.alive(bot, gen)) {
      this._loopTick.gesture = Date.now();
      try {
        await humanSleep(38000, 90000);
        if (!this.alive(bot, gen) || !bot.entity) continue;
        this.mark();
        const r = Math.random();
        if (r < 0.25) {
          bot.setControlState('sneak', true);
          await sleep(randInt(500, 2800));
          bot.setControlState('sneak', false);
        } else if (r < 0.45) {
          for (let i = 0; i < randInt(1,3); i++) {
            bot.setControlState('jump', true); await sleep(200);
            bot.setControlState('jump', false); await sleep(randInt(300,700));
          }
        } else if (r < 0.60) {
          bot.setControlState('back', true);
          await sleep(randInt(300, 900));
          bot.setControlState('back', false);
        } else {
          const sy    = bot.entity.yaw;
          const steps = randInt(5, 12);
          for (let i = 0; i < steps; i++) {
            await bot.look(sy + (Math.PI * 2 * i / steps), randFloat(-0.3, 0.3), false);
            await sleep(randInt(180, 430));
            if (!this.alive(bot, gen)) break;
          }
        }
        this.clearCtrl();
      } catch (_) { this.clearCtrl(); await sleep(5000); }
    }
  }

  // Anti-AFK
  async antiAfkLoop(bot, gen) {
    this._loopTick.antiAfk = Date.now();
    while (this.alive(bot, gen)) {
      this._loopTick.antiAfk = Date.now();
      try {
        await humanSleep(55000, 98000);
        if (!this.alive(bot, gen) || !bot.entity) continue;
        this.mark();
        const act = pick(['forward','back','left','right']);
        bot.setControlState(act, true);
        await sleep(randInt(180, 600));
        bot.setControlState(act, false);
        await bot.look(Math.random() * Math.PI * 2, randFloat(-0.22, 0.22), false);
      } catch (_) { this.clearCtrl(); await sleep(5000); }
    }
  }

  // تعديلات مايكرو
  async microAdjLoop(bot, gen) {
    this._loopTick.microAdj = Date.now();
    while (this.alive(bot, gen)) {
      this._loopTick.microAdj = Date.now();
      try {
        await sleep(randInt(2500, 7500));
        if (!this.alive(bot, gen) || !bot.entity) continue;
        await bot.look(
          bot.entity.yaw   + randFloat(-0.06, 0.06),
          Math.max(-Math.PI/2, Math.min(Math.PI/2, bot.entity.pitch + randFloat(-0.04, 0.04))),
          false
        );
      } catch (_) { await sleep(2000); }
    }
  }

  // تأرجح الذراع
  async swingLoop(bot, gen) {
    this._loopTick.swing = Date.now();
    while (this.alive(bot, gen)) {
      this._loopTick.swing = Date.now();
      try {
        await humanSleep(9000, 38000);
        if (!this.alive(bot, gen)) break;
        try {
          bot.swingArm();
          if (Math.random() < 0.32) { await sleep(randInt(180, 480)); bot.swingArm(); }
        } catch (_) {}
      } catch (_) { await sleep(5000); }
    }
  }

  // hotbar
  async hotbarLoop(bot, gen) {
    this._loopTick.hotbar = Date.now();
    while (this.alive(bot, gen)) {
      this._loopTick.hotbar = Date.now();
      try {
        await humanSleep(4 * 60000, 14 * 60000);
        if (!this.alive(bot, gen)) break;
        const n = Math.random() < 0.35 ? randInt(2,4) : 1;
        for (let i = 0; i < n; i++) {
          try { bot.setQuickBarSlot(randInt(0,8)); } catch (_) {}
          if (n > 1) await sleep(randInt(280, 680));
        }
      } catch (_) { await sleep(60000); }
    }
  }

  // محاكاة حقيبة
  async inventoryLoop(bot, gen) {
    this._loopTick.inventory = Date.now();
    await humanSleep(3 * 60000, 8 * 60000);
    while (this.alive(bot, gen)) {
      this._loopTick.inventory = Date.now();
      try {
        await humanSleep(8 * 60000, 22 * 60000);
        if (!this.alive(bot, gen)) break;
        this.mark();
        try { bot.setQuickBarSlot(randInt(0,8)); } catch (_) {}
        await sleep(randInt(700, 2000));
        try { bot.swingArm(); } catch (_) {}
        await sleep(randInt(500, 1200));
        try { bot.setQuickBarSlot(randInt(0,8)); } catch (_) {}
      } catch (_) { await sleep(60000); }
    }
  }

  // ANTI-05: تفاعل حقيقي مع بلوكات قريبة (findBlock)
  async blockInteractLoop(bot, gen) {
    this._loopTick.blockInt = Date.now();
    await humanSleep(5 * 60000, 11 * 60000);
    while (this.alive(bot, gen)) {
      this._loopTick.blockInt = Date.now();
      try {
        await humanSleep(10 * 60000, 26 * 60000);
        if (!this.alive(bot, gen) || !bot.entity) continue;
        this.mark();

        // BUG-06: البحث عن بلوك حقيقي قريب
        let targetPos = null;
        try {
          const solidBlocks = ['stone','cobblestone','dirt','grass_block','sand',
            'gravel','oak_log','oak_planks','iron_ore','coal_ore','deepslate'];
          for (const name of solidBlocks) {
            try {
              const block = bot.findBlock({ matching: (b) => b.name === name, maxDistance: 4 });
              if (block) { targetPos = block.position.offset(0.5,0.5,0.5); break; }
            } catch (_) {}
          }
        } catch (_) {}

        // إذا لم يجد بلوك حقيقي، استخدم offset بسيط أمامه
        if (!targetPos) {
          const p  = bot.entity.position;
          const dy = randFloat(-0.5, 0.5);
          // BUG-03: نحرك البلوك أمام البوت لا في نفس موقعه
          const dx = Math.sin(bot.entity.yaw) * -2;
          const dz = Math.cos(bot.entity.yaw) * -2;
          targetPos = { x: p.x + dx, y: p.y + dy + 1, z: p.z + dz };
        }

        try {
          await bot.lookAt(targetPos, false);
          await sleep(randInt(400, 1300));
          const swings = randInt(2, 8);
          for (let i = 0; i < swings; i++) {
            try { bot.swingArm(); } catch (_) {}
            await sleep(randInt(200, 420));
            if (!this.alive(bot, gen)) break;
          }
        } catch (_) {}
      } catch (_) { await sleep(5 * 60000); }
    }
  }

  // ركض + قفزات
  async sprintJumpLoop(bot, gen) {
    this._loopTick.sprintJump = Date.now();
    await humanSleep(10 * 60000, 20 * 60000);
    while (this.alive(bot, gen)) {
      this._loopTick.sprintJump = Date.now();
      try {
        await humanSleep(14 * 60000, 38 * 60000);
        if (!this.alive(bot, gen) || !bot.entity) continue;
        this.mark();
        const jumps = randInt(2, 5);
        bot.setControlState('sprint', true);
        bot.setControlState('forward', true);
        for (let i = 0; i < jumps; i++) {
          bot.setControlState('jump', true);  await sleep(200);
          bot.setControlState('jump', false); await sleep(randInt(380, 850));
          if (!this.alive(bot, gen)) break;
        }
        this.clearCtrl();
      } catch (_) { this.clearCtrl(); await sleep(5 * 60000); }
    }
  }

  // ANTI-06: شخصية محسّنة مع سلوك حقيقي
  async personalityLoop(bot, gen) {
    this._loopTick.personality = Date.now();
    await humanSleep(4 * 60000, 11 * 60000);
    while (this.alive(bot, gen)) {
      this._loopTick.personality = Date.now();
      try {
        await humanSleep(7 * 60000, 20 * 60000);
        if (!this.alive(bot, gen) || !bot.entity) continue;
        this.mark();

        // ══ حفّار: يندفع ثم يحفر في بلوك أمامه ══
        if (this.cfg.personality === 'miner') {
          // ركض سريع للأمام
          bot.setControlState('sprint', true);
          bot.setControlState('forward', true);
          for (let i = 0; i < randInt(2,5); i++) {
            bot.setControlState('jump', true); await sleep(200);
            bot.setControlState('jump', false); await sleep(randInt(400,800));
            if (!this.alive(bot, gen)) break;
          }
          this.clearCtrl();

          // توقف وحفر في بلوك أمامه
          if (this.alive(bot, gen) && Math.random() < 0.55) {
            await sleep(randInt(500, 1500));
            // BUG-03: نظر للأمام-أسفل (الكهف) لا لنفس الموقع
            try {
              const yaw   = bot.entity.yaw;
              const pitch = randFloat(0.3, 1.0); // ينظر للأسفل
              await bot.look(yaw, pitch, false);
              await sleep(randInt(200, 600));
              const swings = randInt(5, 12);
              for (let i = 0; i < swings; i++) {
                try { bot.swingArm(); } catch (_) {}
                await sleep(randInt(180, 380));
                if (!this.alive(bot, gen)) break;
              }
            } catch (_) {}
          }

        // ══ بنّاء: حركة بطيئة دقيقة + وضع بلوكات ══
        } else if (this.cfg.personality === 'builder') {
          const steps = randInt(3, 8);
          for (let i = 0; i < steps; i++) {
            if (!this.alive(bot, gen)) break;
            // خطوة صغيرة للأمام
            bot.setControlState('forward', true);
            await sleep(randInt(220, 550));
            bot.setControlState('forward', false);
            // "وضع بلوك" — تأرجح الذراع
            try { bot.swingArm(); } catch (_) {}
            await sleep(randInt(600, 1300));
            // أحياناً يغير الاتجاه قليلاً (يبني بجانبه)
            if (Math.random() < 0.35 && bot.entity) {
              await bot.look(
                bot.entity.yaw + randFloat(-0.7, 0.7),
                randFloat(-0.2, 0.4),
                false
              );
            }
            // أحياناً يتراجع خطوة لينظر للبناء
            if (Math.random() < 0.20) {
              bot.setControlState('back', true);
              await sleep(randInt(300, 700));
              bot.setControlState('back', false);
              await sleep(randInt(500, 1200));
            }
          }
          this.clearCtrl();

        // ══ مستكشف: دوران 360 + اندفاع في اتجاه ══
        } else if (this.cfg.personality === 'explorer') {
          if (!bot.entity) continue;
          // دوران 360 يتأمل المنطقة
          const sy    = bot.entity.yaw;
          const steps = randInt(6, 14);
          for (let i = 0; i < steps; i++) {
            await bot.look(sy + (Math.PI * 2 * i / steps), randFloat(-0.3, 0.3), false);
            await sleep(randInt(200, 450));
            if (!this.alive(bot, gen)) break;
          }
          // "رأى شيئاً مثيراً" — يندفع فجأة
          if (this.alive(bot, gen) && Math.random() < 0.45) {
            await sleep(randInt(800, 2000));
            bot.setControlState('sprint', true);
            bot.setControlState('forward', true);
            await sleep(randInt(2000, 5000));
            // قفزة واحدة أثناء الركض
            if (Math.random() < 0.5) {
              bot.setControlState('jump', true); await sleep(200);
              bot.setControlState('jump', false);
            }
            await sleep(randInt(500, 2000));
            this.clearCtrl();
            // يتوقف وينظر حول (كأنه وصل)
            await sleep(randInt(1000, 3000));
            if (bot.entity) {
              await bot.look(bot.entity.yaw + randFloat(-1.5, 1.5), randFloat(-0.3, 0.3), false);
            }
          }
          this.clearCtrl();
        }

      } catch (_) { this.clearCtrl(); await sleep(5 * 60000); }
    }
  }

  // أكل الطعام
  async eatFood(bot, emergency = false) {
    if (this.eating) return;
    this.eating = true;
    try {
      if (!bot?.entity) return;
      const foodNames = ['bread','cooked_beef','cooked_chicken','cooked_pork_chop',
        'cooked_salmon','cooked_mutton','apple','carrot','baked_potato',
        'melon_slice','cookie','dried_kelp'];
      const food = bot.inventory.items().find((i) => foodNames.some((n) => i.name.includes(n)));
      if (!food) return;
      await bot.equip(food, 'hand');
      await bot.consume();
      this.mark();
    } catch (_) {} finally { this.eating = false; }
  }

  // لقطة للداشبورد
  statusSnapshot() {
    const up = this.spawnTime ? Math.round((Date.now()-this.spawnTime)/1000) : 0;
    return {
      id: this.cfg.id, label: this.cfg.label, emoji: this.cfg.emoji,
      username: this.bot?.username || this.cfg.username,
      personality: this.cfg.personality,
      connected: !!this.bot, connecting: this.connecting,
      uptime: up, totalUptime: this.totalUptime + up,
      sessions: this.sessCount, avgPing: this.avgPing,
      chatOff: this.chatOff, stealth: this.stealth,
      kicks: this.kickHistory.length, speed: this._speed,
    };
  }
}

// ════════════════════════════════════════════════════════════════════════════
//  TeamCoordinator
// ════════════════════════════════════════════════════════════════════════════
class TeamCoordinator {
  constructor() {
    this.slots = [];
    this.live  = new Set();   // IDs متصلة الآن
  }

  addSlot(s) { this.slots.push(s); }

  onConnect(id) {
    this.live.add(id);
    log(null, '✅', `فريق متصل: [${[...this.live].map(i=>i+1).join(',')}]`);
  }

  onDisconnect(id) {
    this.live.delete(id);
    log(null, '⚠️', `فريق انقطع: [${[...this.live].map(i=>i+1).join(',')}]`);
    // STAB-05: إذا الكل انقطع — أعد تشغيل B1 عبر scheduleReconnect (لا مباشرة)
    if (this.live.size === 0) {
      log(null, '🆘', 'لا يوجد بوت متصل — إعادة تشغيل B1');
      const b1 = this.slots[0];
      // BUG-04: نستخدم scheduleReconnect لا connect() مباشرة
      setTimeout(() => { if (!b1.bot && !b1.connecting && !b1.reconnTimer) b1.scheduleReconnect(); }, 5000);
    }
  }

  canLeave(id) { return [...this.live].filter(i => i !== id).length >= 1; }
  count()       { return this.live.size; }
  status()      { return this.slots.map(s => s.statusSnapshot()); }
}

// ════════════════════════════════════════════════════════════════════════════
//  لوحة المراقبة
// ════════════════════════════════════════════════════════════════════════════
function buildDashboard(coord) {
  const team      = coord.status();
  const connected = coord.count();
  const totalSess = team.reduce((a,s)=>a+s.sessions, 0);
  const totalUp   = Math.floor(team.reduce((a,s)=>a+s.totalUptime,0)/3600);

  const cards = team.map((s) => {
    const h  = Math.floor(s.uptime/3600);
    const m  = Math.floor((s.uptime%3600)/60);
    const sc = s.uptime%60;
    const st = s.connected  ? `<span class='tag g'>✅ متصل — ${h}h ${m}m ${sc}s</span>`
             : s.connecting ? `<span class='tag y'>🔄 جاري الاتصال...</span>`
             : `<span class='tag r'>⏳ في الانتظار</span>`;
    return `
<div class='card ${s.connected?"on":""}'>
  <div class='head'>
    <span class='em'>${s.emoji}</span>
    <div><div class='nm'>${s.username}</div><div class='rl'>${s.label} · ${s.personality}</div></div>
    ${st}
  </div>
  <div class='stats'>
    <div class='st'><span>${s.sessions}</span>جلسات</div>
    <div class='st'><span>${Math.floor(s.totalUptime/3600)}h</span>إجمالي</div>
    <div class='st'><span>${s.avgPing??'N/A'}</span>Ping</div>
    <div class='st'><span>${s.kicks}</span>طرود</div>
  </div>
  <div class='flags'>
    <span class='fl ${s.chatOff?"off":"on"}'>شات: ${s.chatOff?'معطّل':'مُفعّل'}</span>
    <span class='fl ${s.stealth?"warn":"on"}'>stealth: ${s.stealth?'مُفعّل':'إيقاف'}</span>
    <span class='fl on'>×${(s.speed||1).toFixed(2)} سرعة</span>
  </div>
</div>`;
  }).join('');

  return `<!DOCTYPE html>
<html dir="rtl" lang="ar">
<head>
<meta charset="UTF-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<meta http-equiv="refresh" content="8"/>
<title>Bot Team v10.0</title>
<style>
*{margin:0;padding:0;box-sizing:border-box}
body{font-family:'Segoe UI',Tahoma,sans-serif;background:#020817;color:#e2e8f0;padding:18px;min-height:100vh}
.wrap{max-width:860px;margin:0 auto}
h1{text-align:center;font-size:1.65rem;color:#22c55e;margin-bottom:5px;text-shadow:0 0 18px rgba(34,197,94,.4)}
.sub{text-align:center;color:#475569;font-size:.84rem;margin-bottom:20px}
.summary{display:flex;gap:14px;justify-content:center;flex-wrap:wrap;margin-bottom:22px;
  background:rgba(13,24,41,.8);border:1px solid rgba(255,255,255,.07);border-radius:14px;padding:16px}
.ss{text-align:center;padding:6px 14px}
.ss span{font-size:1.65rem;font-weight:900;display:block;
  background:linear-gradient(135deg,#22c55e,#86efac);-webkit-background-clip:text;
  -webkit-text-fill-color:transparent;background-clip:text}
.ss small{font-size:.74rem;color:#64748b}
.grid{display:flex;flex-direction:column;gap:14px}
.card{background:#0d1829;border:1px solid rgba(255,255,255,.07);border-radius:14px;padding:18px;transition:border-color .3s}
.card.on{border-color:rgba(34,197,94,.28)}
.head{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:14px}
.em{font-size:2rem;flex-shrink:0}
.nm{font-size:1rem;font-weight:800;color:#fff}
.rl{font-size:.78rem;color:#64748b;margin-top:2px}
.stats{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin-bottom:10px}
.st{text-align:center;padding:8px 4px;background:rgba(255,255,255,.02);border-radius:8px;
  border:1px solid rgba(255,255,255,.05);font-size:.72rem;color:#64748b}
.st span{display:block;font-size:1.15rem;font-weight:900;color:#22c55e;margin-bottom:2px}
.flags{display:flex;gap:8px;flex-wrap:wrap}
.fl{font-size:.76rem;font-weight:700;padding:3px 10px;border-radius:20px}
.fl.on{background:rgba(34,197,94,.10);color:#22c55e;border:1px solid rgba(34,197,94,.22)}
.fl.off{background:rgba(239,68,68,.10);color:#f87171;border:1px solid rgba(239,68,68,.22)}
.fl.warn{background:rgba(245,158,11,.10);color:#fbbf24;border:1px solid rgba(245,158,11,.22)}
.tag{font-size:.80rem;font-weight:800;padding:4px 12px;border-radius:20px;margin-right:auto}
.tag.g{background:rgba(34,197,94,.12);color:#22c55e;border:1px solid rgba(34,197,94,.25)}
.tag.y{background:rgba(245,158,11,.12);color:#fbbf24;border:1px solid rgba(245,158,11,.25)}
.tag.r{background:rgba(239,68,68,.10);color:#f87171;border:1px solid rgba(239,68,68,.22)}
footer{text-align:center;margin-top:18px;color:#1e293b;font-size:.78rem}
@media(max-width:500px){.stats{grid-template-columns:1fr 1fr}}
</style>
</head>
<body>
<div class='wrap'>
  <h1>🤖 Sayed Bot Team v10.0</h1>
  <p class='sub'>نظام 3 بوتات — يتجدد كل 8 ثوانٍ — ${new Date().toLocaleString('ar-EG')}</p>
  <div class='summary'>
    <div class='ss'><span>${connected}/3</span><small>متصل الآن</small></div>
    <div class='ss'><span>${totalSess}</span><small>جلسات مكتملة</small></div>
    <div class='ss'><span>${totalUp}h</span><small>إجمالي الوقت</small></div>
    <div class='ss'><span>${USE_MS_AUTH?'MS':'Offline'}</span><small>التوثيق</small></div>
  </div>
  <div class='grid'>${cards}</div>
  <footer>Bot Team v10.0 — by Sayed | Aternos Anti-Detection</footer>
</div>
</body>
</html>`;
}

// ════════════════════════════════════════════════════════════════════════════
//  التشغيل الرئيسي
// ════════════════════════════════════════════════════════════════════════════
const coordinator = new TeamCoordinator();
const slots = TEAM_CONFIG.map((cfg) => {
  const slot = new BotSlot(cfg, coordinator);
  coordinator.addSlot(slot);
  return slot;
});

// ANTI-07: دخول متداخل حقيقي — B1 الآن، B2 +2-4m، B3 +4-8m
let cum = 0;
slots.forEach((slot, idx) => {
  const delay = idx === 0 ? 0 : (cum += randInt(STAGGER_MIN, STAGGER_MAX));
  setTimeout(() => {
    log(slot.cfg.id, '🚀', `بدء ${slot.cfg.emoji} ${slot.cfg.label} (بعد ${Math.round(delay/60000)}m)`);
    slot.connect();
  }, delay);
});

log(null, '📋', `جدول الدخول: B1=الآن | B2=+${Math.round(STAGGER_MIN/60000)}-${Math.round(STAGGER_MAX/60000)}m | B3=+${Math.round(STAGGER_MIN*2/60000)}-${Math.round(STAGGER_MAX*2/60000)}m`);

// HTTP لوحة المراقبة
const httpServer = http.createServer((req, res) => {
  req.socket.setTimeout(10000);
  if (req.url === '/status') {
    res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    return res.end(JSON.stringify({
      version: '10.0', team: coordinator.status(),
      connected: coordinator.count(),
      server: `${SERVER.host}:${SERVER.port}`,
      auth: USE_MS_AUTH ? 'microsoft' : 'offline',
    }));
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end(buildDashboard(coordinator));
});

httpServer.listen(DASH_PORT, '0.0.0.0', () => {
  log(null, '🌐', `لوحة الفريق: http://0.0.0.0:${DASH_PORT}`);
  log(null, '🚀', `Bot Team v10.0 | ${SERVER.host}:${SERVER.port} | auth: ${USE_MS_AUTH?'microsoft':'offline'}`);
  log(null, '👥', `الفريق: ${TEAM_CONFIG.map(c=>c.username).join(' + ')}`);
});
httpServer.on('error', (e) => log(null, '❌', `HTTP: ${e.message}`));

['SIGINT','SIGTERM'].forEach((sig) => {
  process.on(sig, () => {
    log(null, '🛑', `${sig} — إيقاف آمن`);
    slots.forEach((s) => { try { s.bot?.quit('shutdown'); } catch (_) {} });
    httpServer.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000);
  });
});
