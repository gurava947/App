FROM node:22-bookworm-slim AS build

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-bookworm-slim

WORKDIR /app
ENV NODE_ENV=production \
    INCHAT_DB_PATH=/data/inchat.sqlite \
    INCHAT_UPLOAD_DIR=/data/uploads

COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY --from=build /app/server.mjs ./server.mjs
COPY --from=build /app/dist ./dist

VOLUME ["/data"]
EXPOSE 3005
CMD ["node", "server.mjs"]
