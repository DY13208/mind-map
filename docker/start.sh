#!/bin/sh
set -eu

STOP_FLAG=/tmp/gateway-stopping
rm -f "$STOP_FLAG" /tmp/collab.pid /tmp/mcp.pid /tmp/ai.pid

YIRAN_UPSTREAM=${YIRAN_UPSTREAM:-http://host.docker.internal:18232}
case "$YIRAN_UPSTREAM" in
  http://*|https://*) ;;
  *) echo "[gateway] invalid YIRAN_UPSTREAM" >&2; exit 1 ;;
esac
case "$YIRAN_UPSTREAM" in
  *";"*|*"{"*|*"}"*|*" "*) echo "[gateway] invalid YIRAN_UPSTREAM characters" >&2; exit 1 ;;
esac
YIRAN_UPSTREAM=${YIRAN_UPSTREAM%/}

# 通讯页（按钮派发主服务）的上游。默认当它跑在宿主机上（python comm.py --port 5051）；
# 跑在同 compose 里就写 http://lan-hub:5051，跑在别的机器上就写那台的地址。
JOBHUB_UPSTREAM=${JOBHUB_UPSTREAM:-http://host.docker.internal:5051}
case "$JOBHUB_UPSTREAM" in
  http://*|https://*) ;;
  *) echo "[gateway] invalid JOBHUB_UPSTREAM" >&2; exit 1 ;;
esac
case "$JOBHUB_UPSTREAM" in
  *";"*|*"{"*|*"}"*|*" "*) echo "[gateway] invalid JOBHUB_UPSTREAM characters" >&2; exit 1 ;;
esac
JOBHUB_UPSTREAM=${JOBHUB_UPSTREAM%/}

# /bridge/ 反代的上游：执行主机（页面这台机器）上的桥接。
BRIDGE_UPSTREAM=${BRIDGE_UPSTREAM:-http://host.docker.internal:8799}
case "$BRIDGE_UPSTREAM" in
  http://*|https://*) ;;
  *) echo "[gateway] invalid BRIDGE_UPSTREAM" >&2; exit 1 ;;
esac
case "$BRIDGE_UPSTREAM" in
  *";"*|*"{"*|*"}"*|*" "*) echo "[gateway] invalid BRIDGE_UPSTREAM characters" >&2; exit 1 ;;
esac
BRIDGE_UPSTREAM=${BRIDGE_UPSTREAM%/}

COGNEE_UPSTREAM=${COGNEE_API:-${COGNEE_UPSTREAM:-http://192.168.0.204:8320}}
case "$COGNEE_UPSTREAM" in
  http://*|https://*) ;;
  *) echo "[gateway] invalid COGNEE_UPSTREAM" >&2; exit 1 ;;
esac
case "$COGNEE_UPSTREAM" in
  *";"*|*"{"*|*"}"*|*" "*) echo "[gateway] invalid COGNEE_UPSTREAM characters" >&2; exit 1 ;;
esac
COGNEE_UPSTREAM=${COGNEE_UPSTREAM%/}
COGNEE_API_KEY=${COGNEE_API_KEY:-}
case "$COGNEE_API_KEY" in
  *";"*|*"|"*|*"{"*|*"}"*|*" "*) echo "[gateway] invalid COGNEE_API_KEY characters" >&2; exit 1 ;;
esac

# File KB: nginx serves /api/kb/ and /file-kb-mcp/ only when FILE_KB_ENABLED is true.
case "$(printf '%s' "${FILE_KB_ENABLED:-false}" | tr '[:upper:]' '[:lower:]')" in
  1|true|yes|on) FILE_KB_NGINX_FLAG=1 ;;
  *) FILE_KB_NGINX_FLAG=0 ;;
esac

# Knowledge MCP stays on unless explicitly disabled. Missing service must not block nginx.
case "$(printf '%s' "${KNOWLEDGE_MCP_ENABLED:-true}" | tr '[:upper:]' '[:lower:]')" in
  0|false|off|no) KNOWLEDGE_MCP_NGINX_FLAG=0 ;;
  *) KNOWLEDGE_MCP_NGINX_FLAG=1 ;;
esac

# WeDrive MCP: nginx serves /wedrive-mcp/ only when WEDRIVE_ENABLED is true.
case "$(printf '%s' "${WEDRIVE_ENABLED:-false}" | tr '[:upper:]' '[:lower:]')" in
  1|true|yes|on) WEDRIVE_NGINX_FLAG=1 ;;
  *) WEDRIVE_NGINX_FLAG=0 ;;
esac

# 归档当前构建的 js/css 到 published-assets，跨版本保留历史 chunk：
# 发版后仍停留在旧页面的用户请求旧 chunk 时，nginx 会回退到这里命中真实文件，
# 避免 404 触发 "Loading CSS chunk xxx failed"。只增不删，按文件名去重
# （chunk 文件名已含内容 hash，同名即同内容）。
archive_published_assets() {
  html_root=/usr/share/nginx/html
  keep_root=/app/published-assets
  [ -d "$html_root" ] || return 0
  for sub in js css; do
    [ -d "$html_root/$sub" ] || continue
    mkdir -p "$keep_root/$sub"
    for file in "$html_root/$sub"/*; do
      [ -f "$file" ] || continue
      target="$keep_root/$sub/$(basename "$file")"
      if [ ! -f "$target" ]; then
        cp "$file" "$target" 2>/dev/null || true
      fi
    done
  done
  chmod -R a+rX "$keep_root" 2>/dev/null || true
}
archive_published_assets

sed -e "s|__YIRAN_UPSTREAM__|$YIRAN_UPSTREAM|g" \
    -e "s|__FILE_KB_ENABLED__|$FILE_KB_NGINX_FLAG|g" \
    -e "s|__KNOWLEDGE_MCP_ENABLED__|$KNOWLEDGE_MCP_NGINX_FLAG|g" \
    -e "s|__WEDRIVE_ENABLED__|$WEDRIVE_NGINX_FLAG|g" \
    -e "s|__COGNEE_UPSTREAM__|$COGNEE_UPSTREAM|g" \
    -e "s|__COGNEE_API_KEY__|$COGNEE_API_KEY|g" \
    -e "s|__JOBHUB_UPSTREAM__|$JOBHUB_UPSTREAM|g" \
    -e "s|__BRIDGE_UPSTREAM__|$BRIDGE_UPSTREAM|g" \
  /etc/nginx/nginx.conf.template > /etc/nginx/nginx.conf
echo "[gateway] Yiran upstream: $YIRAN_UPSTREAM"
echo "[gateway] Cognee upstream: $COGNEE_UPSTREAM"
echo "[gateway] Job hub upstream: $JOBHUB_UPSTREAM"
echo "[gateway] Bridge upstream: $BRIDGE_UPSTREAM"
echo "[gateway] File KB enabled: $FILE_KB_NGINX_FLAG"
echo "[gateway] Knowledge MCP enabled: $KNOWLEDGE_MCP_NGINX_FLAG"

echo "[gateway] waiting for postgres ${PGHOST:-postgres}:${PGPORT:-5432}..."
i=0
while [ "$i" -lt 60 ]; do
  if node -e "
    const { Client } = require('/app/simple-mind-map/node_modules/pg')
    const c = new Client()
    c.connect()
      .then(() => c.query('select 1'))
      .then(() => c.end())
      .then(() => process.exit(0))
      .catch(() => process.exit(1))
  " >/dev/null 2>&1; then
    break
  fi
  i=$((i + 1))
  sleep 1
done

if [ "$i" -ge 60 ]; then
  echo "[gateway] postgres is not ready" >&2
  exit 1
fi

echo "[gateway] starting collab / mcp / ai / nginx"

supervise() {
  name=$1
  pidfile=$2
  shift 2
  delay=1
  while [ ! -f "$STOP_FLAG" ]; do
    echo "[gateway] starting $name"
    "$@" &
    pid=$!
    echo "$pid" > "$pidfile"
    set +e
    wait "$pid"
    status=$?
    set -e
    rm -f "$pidfile"
    if [ -f "$STOP_FLAG" ]; then
      break
    fi
    echo "[gateway] $name exited ($status); restart in ${delay}s" >&2
    sleep "$delay"
    delay=$((delay * 2))
    if [ "$delay" -gt 30 ]; then
      delay=30
    fi
  done
}

flag_on() {
  case "$(printf '%s' "${1:-}" | tr '[:upper:]' '[:lower:]')" in
    0|false|off|no) return 1 ;;
    *) return 0 ;;
  esac
}

run_knowledge=false
run_wiki=false
if flag_on "${KNOWLEDGE_COMPILER_ENABLED:-true}"; then
  run_knowledge=true
fi
if flag_on "${WIKI_COMPILER_ENABLED:-true}" && flag_on "${WIKI_COMPILER_SYNC_ENABLED:-true}"; then
  run_wiki=true
fi
supervise collab /tmp/collab.pid env \
  NODE_OPTIONS=--max-old-space-size=3072 \
  KNOWLEDGE_COMPILER_ENABLED=false \
  WIKI_COMPILER_SYNC_ENABLED=false \
  node /app/simple-mind-map/bin/collabServer.js &
collab_loop=$!

echo "[gateway] waiting for collab http://127.0.0.1:1234/api/health ..."
i=0
while [ "$i" -lt 120 ]; do
  if node -e "
    require('http')
      .get('http://127.0.0.1:1234/api/health', res => {
        res.resume()
        process.exit(res.statusCode === 200 ? 0 : 1)
      })
      .on('error', () => process.exit(1))
  " >/dev/null 2>&1; then
    break
  fi
  i=$((i + 1))
  sleep 1
done

if [ "$i" -ge 120 ]; then
  echo "[gateway] collab is not ready" >&2
  exit 1
fi

echo "[gateway] collab is ready"
# Collab owns the shared schema. Compilers start after its health check passes.
if [ "$run_knowledge" = true ] || [ "$run_wiki" = true ]; then
  supervise compilers /tmp/compilers.pid env \
    KNOWLEDGE_COMPILER_ENABLED="$run_knowledge" \
    WIKI_COMPILER_SYNC_ENABLED="$run_wiki" \
    node /app/simple-mind-map/bin/compilerProcess.js &
  compiler_loop=$!
else
  compiler_loop=
  echo "[gateway] background compilers disabled"
fi

supervise mcp /tmp/mcp.pid node /app/simple-mind-map/bin/mcpServer.mjs --http &
mcp_loop=$!
supervise ai /tmp/ai.pid node /app/web/scripts/ai.js &
ai_loop=$!
nginx -g 'daemon off;' &
nginx_pid=$!

kill_pidfile() {
  file=$1
  if [ -f "$file" ]; then
    pid=$(cat "$file")
    kill "$pid" 2>/dev/null || true
  fi
}

cleanup() {
  touch "$STOP_FLAG"
  kill_pidfile /tmp/collab.pid
  kill_pidfile /tmp/compilers.pid
  kill_pidfile /tmp/mcp.pid
  kill_pidfile /tmp/ai.pid
  if [ -n "${compiler_loop:-}" ]; then
    kill "$compiler_loop" 2>/dev/null || true
  fi
  kill "$collab_loop" "$mcp_loop" "$ai_loop" "$nginx_pid" 2>/dev/null || true
  if [ -n "${compiler_loop:-}" ]; then
    wait "$compiler_loop" 2>/dev/null || true
  fi
  wait "$collab_loop" "$mcp_loop" "$ai_loop" "$nginx_pid" 2>/dev/null || true
}

shutdown() {
  trap - TERM INT
  cleanup
  exit 0
}

trap shutdown TERM INT

set +e
wait "$nginx_pid"
nginx_status=$?
set -e
echo "[gateway] nginx exited ($nginx_status)" >&2
cleanup
exit 1
