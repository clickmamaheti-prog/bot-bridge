#!/bin/bash
# Bot Bridge — jalankan dari folder repo ini.
cd "$(dirname "$0")"
set -a
source .env
set +a
# MCP server (HTTP 127.0.0.1:18084) — dibutuhkan MCP client bot lewat jembatan stdio.
# Nyalakan bila belum jalan; jangan sentuh yang sudah jalan.
if ! curl -fs -m 2 http://127.0.0.1:18084/health >/dev/null 2>&1; then
  nohup python3 "$(dirname "$0")/mcp-server.py" > /tmp/mcp-server.log 2>&1 &
  sleep 1
fi
exec node index.js
