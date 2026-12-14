# ---- build ----
FROM node:22-alpine AS build
WORKDIR /src
COPY package.json package-lock.json ./
COPY server/package.json server/prisma.config.ts server/
COPY server/prisma server/prisma
COPY web/package.json web/
RUN npm ci
COPY shared shared
COPY server server
COPY web web
RUN npm run build

# ---- runtime ----
FROM node:22-alpine
ENV NODE_ENV=production PORT=8080 STATIC_DIR=/app/web/dist
WORKDIR /app
COPY package.json package-lock.json ./
COPY server/package.json server/prisma.config.ts server/
COPY server/prisma server/prisma
COPY web/package.json web/
# prisma CLI is needed at runtime for "migrate deploy" on start.
RUN npm ci -w server --include=dev --ignore-scripts && npm cache clean --force
COPY --from=build /src/server/dist server/dist
COPY --from=build /src/server/src/generated server/src/generated
COPY --from=build /src/web/dist web/dist
USER node
WORKDIR /app/server
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --retries=3 CMD wget -qO- http://127.0.0.1:8080/api/health || exit 1
# Apply pending database migrations, then start.
CMD ["sh", "-c", "npx prisma migrate deploy && node dist/index.js"]
