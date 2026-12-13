FROM node:22-slim

# ffmpeg brukes av kompatibilitetsmodus (gjør om lyd som nettleseren ikke støtter)
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# bygg skript og stilark for alle nettlesere, også eldre TV-er; fjern byggeverktøy etterpå
RUN npm run build && npm prune --omit=dev

ENV NODE_ENV=production
EXPOSE 3000
CMD ["node", "server.js"]
