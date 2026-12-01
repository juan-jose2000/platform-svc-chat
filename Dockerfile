# syntax=docker/dockerfile:1.7
# Mismo patrón que scheduling y teachers: el token de GitHub llega como secreto de construcción
# (gh_token) y no queda en ninguna capa de la imagen final.

FROM node:24-alpine AS deps
WORKDIR /app
RUN apk add --no-cache git
COPY package.json package-lock.json ./
RUN --mount=type=secret,id=gh_token \
    GH_TOKEN="$(cat /run/secrets/gh_token)" && \
    git config --global url."https://x-access-token:${GH_TOKEN}@github.com/".insteadOf "ssh://git@github.com/" && \
    git config --global --add url."https://x-access-token:${GH_TOKEN}@github.com/".insteadOf "git@github.com:" && \
    git config --global --add url."https://x-access-token:${GH_TOKEN}@github.com/".insteadOf "https://github.com/" && \
    npm ci && \
    rm -f /root/.gitconfig

FROM deps AS build
COPY . .
RUN npm run build

FROM deps AS prod-deps
RUN npm prune --omit=dev

FROM node:24-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
USER node
EXPOSE 3006
CMD ["node", "dist/main"]
