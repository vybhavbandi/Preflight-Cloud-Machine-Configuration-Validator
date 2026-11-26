# Reproducible Linux container for Preflight (CLOUD-188)
FROM node:22-bookworm-slim

ARG BUTANE_TAG=v2.28.0
WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends curl ca-certificates \
  && mkdir -p /app/bin \
  && curl -fsSL "https://github.com/coreos/ignition/releases/download/${BUTANE_TAG}/butane-x86_64-unknown-linux-gnu" -o /app/bin/butane \
  && curl -fsSL "https://github.com/coreos/ignition/releases/download/${BUTANE_TAG}/ignition-validate-x86_64-linux" -o /app/bin/ignition-validate \
  && chmod +x /app/bin/butane /app/bin/ignition-validate \
  && apt-get purge -y curl && apt-get autoremove -y && rm -rf /var/lib/apt/lists/*

COPY package*.json ./
RUN npm ci --omit=dev

COPY . .

ENV HOST=0.0.0.0
ENV PORT=3088
EXPOSE 3088

CMD ["npm", "start"]
