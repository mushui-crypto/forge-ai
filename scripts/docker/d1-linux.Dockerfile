FROM node:24-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends procps socat git && rm -rf /var/lib/apt/lists/*
WORKDIR /workspace
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
