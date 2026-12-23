FROM node:22-slim

# Install Python 3 + curl + latest yt-dlp binary
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 \
    curl \
    ca-certificates \
  && curl -L https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp -o /usr/local/bin/yt-dlp \
  && chmod a+rx /usr/local/bin/yt-dlp \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Build React frontend
COPY client/package*.json ./client/
RUN npm --prefix client ci
COPY client ./client
RUN npm --prefix client run build

# Install Express backend production dependencies
COPY server/package*.json ./server/
RUN npm --prefix server ci --omit=dev
COPY server ./server

ENV NODE_ENV=production
ENV YTDLP_JS_RUNTIME=node
EXPOSE 5000

CMD ["node", "server/src/index.js"]
