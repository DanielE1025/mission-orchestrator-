#!/bin/zsh
# Mission 03 Final console: builds the UI if needed and serves http://127.0.0.1:4310 (run in a normal terminal).
cd "${0:A:h:h}"
export PATH=~/Documents/Codex/.tools/node-v26.13.1-darwin-arm64/bin:$PATH
if [[ ! -d web/dist || "$1" == "--build" ]]; then (cd web && npx vite build) || exit 1; fi
lsof -ti tcp:4310 | xargs kill 2>/dev/null; sleep 0.5
exec .venv/bin/python -m uvicorn backend.app:app --host 127.0.0.1 --port 4310
