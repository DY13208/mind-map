FROM node:20-bookworm-slim AS deps
WORKDIR /src

# Playwright postinstall 会下浏览器；y-websocket 可选依赖 leveldown 会在
# slim 镜像里编译原生模块，两者都会让 docker build 长时间停在 npm ci。
ENV PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 \
    PUPPETEER_SKIP_DOWNLOAD=1 \
    npm_config_fund=false \
    npm_config_audit=false \
    npm_config_update_notifier=false

COPY web/package.json web/package-lock.json ./web/
COPY simple-mind-map/package.json simple-mind-map/package-lock.json ./simple-mind-map/
# vue-cli 在 devDependencies，前端构建必须装上。
RUN cd web && npm ci
# 协作服务不需要测试工具，也不需要 y-leveldb/leveldown。
RUN cd simple-mind-map && npm ci --omit=dev --omit=optional

FROM deps AS build
COPY web ./web
COPY simple-mind-map ./simple-mind-map
# headerMapping.js imports shared excel form rules from the file-kb service.
# The frontend bundle needs that file at build time; it is not copied into the runtime image.
COPY services/file-kb/src/shared ./services/file-kb/src/shared
RUN rm -rf /src/web/node_modules/simple-mind-map \
  && mkdir -p /src/web/node_modules/simple-mind-map \
  && tar -C /src/simple-mind-map --exclude=./node_modules -cf - . \
    | tar -C /src/web/node_modules/simple-mind-map -xf -
WORKDIR /src/web
ENV NODE_ENV=production
ENV PUBLIC_PATH=/
# vue-cli treats CI as "fail on webpack warnings" (missing export, asset size).
# Compose/CI hosts often inject CI=1 into the build; that must not fail the image.
ENV CI=""
ENV NODE_OPTIONS="--openssl-legacy-provider --max-old-space-size=4096"
RUN npx vue-cli-service build --dest /out/web

FROM node:20-bookworm-slim
# 构建容器不会继承宿主机的 Clash 代理，而 deb.debian.org 在国内经常解析到
# 被墙的 Fastly 节点（表现为 apt-get update 卡几百秒后 Connection failed）。
# 这里默认换成阿里云镜像源，保证构建可复现；需要时用
# --build-arg DEBIAN_MIRROR=deb.debian.org 覆盖回官方源。
ARG DEBIAN_MIRROR=mirrors.aliyun.com
RUN set -eux; \
  node -e "require('fs').writeFileSync('/tmp/node-root-ca.pem', require('tls').rootCertificates.join(String.fromCharCode(10)))"; \
  for f in /etc/apt/sources.list.d/debian.sources /etc/apt/sources.list; do \
    if [ -f "$f" ]; then sed -i "s|deb.debian.org|${DEBIAN_MIRROR}|g" "$f"; fi; \
  done; \
  apt-get update -o Acquire::Retries=3 -o Acquire::https::CaInfo=/tmp/node-root-ca.pem; \
  apt-get install -y --no-install-recommends -o Acquire::https::CaInfo=/tmp/node-root-ca.pem nginx ca-certificates; \
  rm -f /tmp/node-root-ca.pem; \
  rm -rf /var/lib/apt/lists/*; \
  mkdir -p /usr/share/nginx/html /var/log/nginx /var/cache/nginx /tmp

WORKDIR /app
COPY web/scripts ./web/scripts
COPY web/package.json ./web/package.json
COPY simple-mind-map ./simple-mind-map
COPY services/file-kb/src/config.js ./services/file-kb/src/config.js
COPY services/file-kb/src/docling ./services/file-kb/src/docling
COPY services/file-kb/src/structurer/blocks.js ./services/file-kb/src/structurer/blocks.js
COPY --from=deps /src/web/node_modules ./web/node_modules
COPY --from=deps /src/simple-mind-map/node_modules ./simple-mind-map/node_modules
COPY --from=build /out/web /usr/share/nginx/html
COPY docker/runtime-config.js /usr/share/nginx/html/runtime-config.js
COPY docker/nginx.conf /etc/nginx/nginx.conf.template
COPY docker/start.sh /app/start.sh

ENV HOST=127.0.0.1 \
    PORT=1234 \
    MCP_HOST=127.0.0.1 \
    MCP_PORT=3847 \
    MIND_MAP_API=http://127.0.0.1:1234 \
    GATEWAY=1 \
    NODE_ENV=production

RUN sed -i 's/\r$//' /app/start.sh \
  && chmod +x /app/start.sh \
  && mkdir -p /app/output \
  && chmod -R a+rX /usr/share/nginx/html

EXPOSE 80
CMD ["/app/start.sh"]
