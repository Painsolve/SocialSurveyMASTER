FROM node:22-slim

WORKDIR /app

# Install dependencies (including tsx and vite)
COPY package.json package-lock.json* ./
RUN npm install --no-audit --no-fund

# Copy server, shared runtime modules, and frontend source
COPY server.ts tsconfig.json vite.config.ts index.html ./
COPY server ./server
COPY shared ./shared
COPY src ./src
COPY public ./public

# Build the SPA so full-stack Cloud Run deploys (e.g. AI Studio Share) serve the UI;
# API-only deploys pass SERVE_STATIC=false at runtime.
RUN npm run build

ENV NODE_ENV=production
ENV PORT=8080

EXPOSE 8080

CMD ["./node_modules/.bin/tsx", "server.ts"]
