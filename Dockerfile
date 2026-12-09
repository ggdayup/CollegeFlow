# syntax=docker/dockerfile:1

FROM node:22-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json prisma.config.ts ./
COPY prisma/schema.prisma ./prisma/schema.prisma
RUN npm ci

COPY index.html vite.config.ts tsconfig.json ./
COPY src/ ./src/
COPY server/ ./server/
RUN npx prisma generate && npm run build

FROM node:22-alpine AS prod-deps
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY --from=builder /app/node_modules/.prisma ./node_modules/.prisma

FROM node:22-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV BFF_PORT=38090

COPY --from=prod-deps /app/node_modules ./node_modules
COPY package.json prisma.config.ts ./
COPY prisma/schema.prisma ./prisma/schema.prisma
COPY --from=builder /app/dist ./dist
COPY server/ ./server/
COPY src/types/ ./src/types/
COPY src/utils/ ./src/utils/

RUN mkdir -p /app/reports && chown -R node:node /app/reports
USER node

EXPOSE 38090

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${BFF_PORT:-38090}/api/health" || exit 1

CMD ["./node_modules/.bin/tsx", "server/server.ts"]
