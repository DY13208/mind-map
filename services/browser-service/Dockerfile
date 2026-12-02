FROM node:22-bookworm-slim
WORKDIR /app
COPY services/browser-service/package*.json ./
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund
COPY services/browser-service/*.cjs ./
COPY simple-mind-map/bin/browserSignature.js ./signature.cjs
COPY docker/browser/seccomp.json ./seccomp.json
EXPOSE 3020
CMD ["node", "server.cjs"]
