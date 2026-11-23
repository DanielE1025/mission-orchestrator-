#!/bin/zsh
# Local console API helper for testing: api.sh METHOD PATH [json]   (adds the console write header)
m=$1; p=$2; shift 2
if [[ -n "$1" ]]; then curl -sS -X "$m" -H 'X-MBC-Console: 1' -H 'Content-Type: application/json' --data-binary "$1" "http://127.0.0.1:4310$p"
else curl -sS -X "$m" -H 'X-MBC-Console: 1' "http://127.0.0.1:4310$p"; fi
echo
