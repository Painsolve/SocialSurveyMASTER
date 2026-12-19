FROM node:22-slim

WORKDIR /app

# Install runtime dependencies (including tsx for running server.ts directly)
COPY package.json package-lock.json* ./
RUN npm install --no-audit --no-fund

# Copy server source and runtime config (skip frontend dist/ build for API-only container)
COPY server.ts tsconfig.json ./
COPY server ./server

ENV NODE_ENV=production
ENV SERVE_STATIC=false
ENV PORT=8080

EXPOSE 8080

CMD ["npx", "tsx", "server.ts"]
