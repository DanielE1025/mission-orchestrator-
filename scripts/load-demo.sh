#!/bin/zsh
# Upload the demo mission documents into the running console and publish them to the agent (same as the UI does).
cd "${0:A:h}/../demo-package/upload" || exit 1
args=(); for f in *; do args+=(-F "files=@$f"); done
curl -sS -H 'X-MBC-Console: 1' "${args[@]}" http://127.0.0.1:4310/api/documents | python3 -c "import sys,json; [print(' ', d['filename'], d['type'], d['status']) for d in json.load(sys.stdin)['docs']]"
curl -sS -X POST -H 'X-MBC-Console: 1' -H 'Content-Type: application/json' -d '{}' http://127.0.0.1:4310/api/mission/publish; echo
curl -sS -X POST -H 'X-MBC-Console: 1' http://127.0.0.1:4310/api/reset; echo
