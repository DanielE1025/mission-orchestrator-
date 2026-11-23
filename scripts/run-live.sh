#!/bin/zsh
# Start the v2 console in live mode on 127.0.0.1:4310 (stops an older instance on that port first).
cd "${0:A:h}/.." || exit 1
export PATH="$HOME/Documents/Codex/.tools/node-v26.13.1-darwin-arm64/bin:$PATH"
pids=$(lsof -ti tcp:4310 -sTCP:LISTEN); [[ -n "$pids" ]] && kill $pids && sleep 1
[[ "$1" == "--no-build" ]] && cmd=start || cmd=demo
MBC_ENV="$PWD/.env" MBC_MODE=live MBC_ALLOW_LIVE_RESET=1 npm run $cmd
