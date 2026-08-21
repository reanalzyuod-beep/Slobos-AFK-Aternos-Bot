FROM node:22-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 make g++ \
 && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund

COPY bot.js bot-team.js ./

EXPOSE 7860

ENV PORT=7860

CMD ["node", "bot-team.js"]
