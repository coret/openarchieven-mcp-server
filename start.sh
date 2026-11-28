#!/bin/bash
set -e
cd /home/http/www.openarch.nl/mcp

export NODE_ENV=production
export PORT=3001
# Only reachable through the Apache reverse proxy (mcp.openarchieven.nl).
export HOST=127.0.0.1
# Deployment tag in the upstream User-Agent (host=hosted) and in the logs.
export MCP_DEPLOYMENT=hosted
export LOG_LEVEL=info
# export ALLOWED_ORIGINS=
# export REDIS_URL=redis://localhost:6379/5
# export CACHE_TTL=3600

./node_modules/.bin/tsx generate.ts ./openapi.yaml
./node_modules/.bin/vite build

exec ./node_modules/.bin/tsx server.ts
