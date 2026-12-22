# Build context: services/
FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /srv/wedrive-mcp
COPY wedrive-mcp/package.json wedrive-mcp/package-lock.json ./
RUN npm install --omit=dev --no-audit --no-fund && npm cache clean --force
COPY wedrive-mcp/src ./src
USER node
EXPOSE 18802
HEALTHCHECK --interval=10s --timeout=5s --retries=6 --start-period=10s \
  CMD node -e "require('http').get('http://127.0.0.1:'+(process.env.WEDRIVE_MCP_PORT||18802)+'/health',r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))"
CMD ["node", "src/server.mjs"]
