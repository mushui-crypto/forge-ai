FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends systemd python3 procps socat passwd && rm -rf /var/lib/apt/lists/*
WORKDIR /workspace
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
