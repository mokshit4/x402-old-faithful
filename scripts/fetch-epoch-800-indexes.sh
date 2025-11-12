#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

OUT_DIR="./of-data/800"
mkdir -p "$OUT_DIR"

# Root CID for epoch 800 indexes (present in the index filenames)
ROOT_CID="bafyreihbskxs2lpeheihm2plzlf7vo6gguczmnb7xntm2qf2tkpowc5do4"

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
    echo "  FAITHFUL_BIN=\"\$HOME/Downloads/faithful-cli\" bash scripts/fetch-epoch-800-indexes.sh"
    exit 1
  fi
fi

echo "Using binary: $BIN"
echo "Fetching epoch 800 indexes via Filecoin for root CID: ${ROOT_CID}"
echo "Output directory: ${OUT_DIR}"

# Use a conservative DAG scope; adjust if you want to fetch more linked data
"$BIN" fetch "${ROOT_CID}" --out "${OUT_DIR}" --dag-scope=block

echo "Done. Files in ${OUT_DIR}:"
ls -lh "${OUT_DIR}" || true


