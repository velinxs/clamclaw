#!/usr/bin/env bash
# Fetch the prompt-injection classifier used by clamclaw.
# Model: marklkelly/bert-tiny-injection-detector (Apache-2.0), pinned revision.
set -euo pipefail
REV=a599dc7ab2552bca0d097e2b4afa7cb584638da4
BASE="https://huggingface.co/marklkelly/bert-tiny-injection-detector/resolve/$REV"
DIR="$(cd "$(dirname "$0")" && pwd)/bert-tiny"
mkdir -p "$DIR"
fetch() { curl -sfL -o "$DIR/$2" "$BASE/$1"; [ -s "$DIR/$2" ] || { echo "empty: $1" >&2; exit 1; }; }
fetch onnx/opset11/model.fp32.onnx model.fp32.onnx
fetch tokenizer.json tokenizer.json
fetch LICENSE LICENSE
fetch NOTICE NOTICE
echo "$REV" > "$DIR/REVISION"
echo "model ready in $DIR"
