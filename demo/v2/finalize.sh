#!/usr/bin/env bash
# Final cut: intro b-roll, then the narrated demo with burned-in captions
# overlaid at the bottom of the full-size frame.
#   demo/v2/finalize.sh [narrated.mp4] [intro.mp4] [out.mp4]
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
MAIN="${1:-$ROOT/demo/clamclaw-v2-narrated.mp4}"
INTRO="${2:-$ROOT/gemini_generated_video.mp4}"
OUT="${3:-$ROOT/demo/clamclaw-v2-final.mp4}"
SRT="${MAIN%.mp4}.srt"
[ -f "$SRT" ] || { echo "missing $SRT; run demo/v2/narrate.py first" >&2; exit 1; }
W=$(mktemp -d); trap 'rm -rf "$W"' EXIT

# Captions overlay the full-size frame, bottom centre, on a semi-transparent box.
STYLE="FontName=Noto Sans,FontSize=10,Bold=1,PrimaryColour=&H00FFFFFF,OutlineColour=&H60000000,BackColour=&H60000000,BorderStyle=3,Outline=6,Shadow=0,Alignment=2,MarginV=14,WrapStyle=0"
cp "$SRT" "$W/c.srt"

# 1. Demo: full-size terminal with captions overlaid.
ffmpeg -loglevel error -y -i "$MAIN" -filter_complex \
  "[0:v]subtitles=$W/c.srt:force_style='$STYLE',fps=30,format=yuv420p[v];[0:a]aresample=48000,aformat=channel_layouts=stereo[a]" \
  -map "[v]" -map "[a]" -c:v libx264 -preset medium -crf 18 -c:a aac -b:a 160k "$W/main.mp4"

# 2. Intro: 1080p30, music fades out over its last second, picture fades to black.
D=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$INTRO")
F=$(python3 -c "print(max(0, $D - 1))")
ffmpeg -loglevel error -y -i "$INTRO" -filter_complex \
  "[0:v]scale=1920:1080:flags=lanczos,fps=30,fade=t=out:st=$F:d=1,format=yuv420p[v];[0:a]aresample=48000,aformat=channel_layouts=stereo,afade=t=out:st=$F:d=1[a]" \
  -map "[v]" -map "[a]" -c:v libx264 -preset medium -crf 18 -c:a aac -b:a 160k "$W/intro.mp4"

# 3. Join, and keep a soft caption track (shifted past the intro) for players that want it.
printf "file '%s'\nfile '%s'\n" "$W/intro.mp4" "$W/main.mp4" > "$W/list.txt"
ffmpeg -loglevel error -y -f concat -safe 0 -i "$W/list.txt" -c copy "$W/joined.mp4"
ffmpeg -loglevel error -y -itsoffset "$D" -i "$SRT" "$W/shifted.srt"
ffmpeg -loglevel error -y -i "$W/joined.mp4" -i "$W/shifted.srt" -map 0 -map 1 -c copy -c:s mov_text \
  -metadata:s:s:0 language=eng -movflags +faststart "$OUT"
cp "$W/shifted.srt" "${OUT%.mp4}.srt"
echo "final: $OUT ($(ffprobe -v error -show_entries format=duration -of csv=p=0 "$OUT")s)"
