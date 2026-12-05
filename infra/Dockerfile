# syntax=docker/dockerfile:1
# Uma única receita para as 6 aplicações (ARG APP), para que todas usem exatamente a mesma base e dependências.
ARG NODE_IMAGE=node:24.23.0-alpine

FROM ${NODE_IMAGE} AS build
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY nest-cli.json tsconfig.json ./
COPY libs ./libs
COPY apps ./apps
ARG APP
# O webpack grava em dist/<root do projeto>/main.js (apps/monolith ou apps/microservices/<serviço>);
# o root vem do nest-cli.json, e o bundle é copiado para um caminho fixo.
RUN test -n "${APP}" && npx nest build "${APP}" \
 && cp "dist/$(node -p "require('./nest-cli.json').projects['${APP}'].root")/main.js" /src/main.js

FROM ${NODE_IMAGE} AS prod-deps
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

FROM ${NODE_IMAGE}
ENV NODE_ENV=production
WORKDIR /app
COPY --from=prod-deps /src/node_modules ./node_modules
COPY --from=build /src/main.js ./main.js
USER node
EXPOSE 3000
CMD ["node", "main.js"]
