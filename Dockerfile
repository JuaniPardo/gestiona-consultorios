# API y app en un solo contenedor. Escucha en PORT y no guarda nada en disco.
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build:app && npm run build:api && npm prune --omit=dev

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production STATIC_DIR=dist-app
COPY --from=build /app/package.json ./
COPY --from=build /app/node_modules/ ./node_modules/
COPY --from=build /app/dist-app/ ./dist-app/
COPY --from=build /app/dist-server/ ./dist-server/
COPY server/certs/ ./server/certs/
USER node
CMD ["node", "dist-server/index.js"]
