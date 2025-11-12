#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

CFG="${FAITHFUL_CFG:-./epoch-800.yml}"
if [[ ! -f "$CFG" ]]; then
  echo "Config $CFG not found."
  exit 1
fi

# Allow overriding the binary via FAITHFUL_BIN
BIN="${FAITHFUL_BIN:-}"
if [[ -z "${BIN}" ]]; then
  if command -v faithful-cli >/dev/null 2>&1; then
    BIN="$(command -v faithful-cli)"
  elif [[ -x "./faithful-cli" ]]; then
    BIN="./faithful-cli"
  elif [[ -x "./faithful" ]]; then
    BIN="./faithful"
  else
    echo "faithful-cli is not in PATH and no local ./faithful-cli found."
    echo "Set FAITHFUL_BIN to the binary path, or place the binary as ./faithful-cli."
    echo "Example:"
    echo "  FAITHFUL_BIN=\"\$HOME/Downloads/faithful-cli\" yarn faithful:epoch800"
    exit 1
  fi
fi

echo "Using binary: $BIN"
echo "Starting Old Faithful (epoch 800) HTTP JSON-RPC on :8000 and gRPC on :8001 ..."
"$BIN" rpc --listen :8000 --grpc-listen :8001 "$CFG"


