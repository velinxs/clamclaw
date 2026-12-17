#!/usr/bin/env bash
# Fetch the prompt-injection classifier used by clamclaw --strict.
# Model: marklkelly/bert-tiny-injection-detector (Apache-2.0), pinned revision,
# laid out the way transformers.js expects a local model.
set -euo pipefail
REV=a599dc7ab2552bca0d097e2b4afa7cb584638da4
BASE="https://huggingface.co/marklkelly/bert-tiny-injection-detector/resolve/$REV"
DIR="${1:-$(cd "$(dirname "$0")" && pwd)/bert-tiny-injection-detector}"
mkdir -p "$DIR/onnx"
fetch() { curl -sfL -o "$DIR/$2" "$BASE/$1"; [ -s "$DIR/$2" ] || { echo "empty: $1" >&2; exit 1; }; }
fetch config.json config.json
fetch tokenizer.json tokenizer.json
fetch tokenizer_config.json tokenizer_config.json
fetch special_tokens_map.json special_tokens_map.json
fetch onnx/opset11/model.fp32.onnx onnx/model.onnx
fetch LICENSE LICENSE
fetch NOTICE NOTICE
echo "$REV" > "$DIR/REVISION"
echo "model ready in $DIR"
