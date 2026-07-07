# syntax=docker/dockerfile:1

# ---- builder: install all deps and compile TypeScript ----------------------
FROM node:18.20.7-alpine AS builder
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
COPY test ./test
RUN npm run build

# ---- runtime: prod deps + compiled output only -----------------------------
FROM node:18.20.7-alpine AS runtime
ENV NODE_ENV=production
WORKDIR /app

# curl is used by the container healthcheck (see docker-compose.yml).
RUN apk add --no-cache curl

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# The runtime needs: compiled JS, the static UI, and the RDS CA bundle.
# It does NOT need src/ — `#root/*` resolves to build/src/*.js at runtime.
COPY --from=builder /app/build ./build
COPY public ./public
COPY certs ./certs

EXPOSE 4100
USER node
CMD ["node", "build/src/server.js"]
