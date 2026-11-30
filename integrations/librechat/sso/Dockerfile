FROM node:24-bookworm-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --omit=optional --no-audit --no-fund
COPY *.mjs ./
USER node
EXPOSE 3090
CMD ["node", "server.mjs"]
