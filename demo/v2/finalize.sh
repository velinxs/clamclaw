#!/usr/bin/env bash
# Builds the final demo cut by joining three parts in order:
#   1. Upscaled opening b-roll: optional trimmed features reel crossfaded into
#      the architecture intro, fading out over the final second
#   2. Narrated terminal demo with burned-in bottom captions (fades in and out)
#   3. Optional upscaled outro card (fades in and out)
# Also shifts the .srt captions past the opening and embeds them as a soft
# English subtitle track alongside a matching sidecar .srt file.
#   demo/v2/finalize.sh [narrated.mp4] [intro.mp4] [out.mp4] [outro.mp4] [features.mp4]
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
MAIN="${1:-$ROOT/demo/clamclaw-v2-narrated.mp4}"
INTRO="${2:-$ROOT/demo/gemini_generated_video (1).mp4}"
OUT="${3:-$ROOT/demo/clamclaw-v2-final.mp4}"
OUTRO="${4:-$ROOT/demo/gemini_generated_video outro.mp4}"
FEATURES="${5:-$ROOT/demo/features.mp4}"
# Cut features.mp4 at 6.8s (right after the 4th panel, before its logo) and
# blend the last 0.6s into the start of the architecture intro.
FEATURES_TRIM="6.8"
XFADE_DUR="0.6"
SRT="${MAIN%.mp4}.srt"
[ -f "$SRT" ] || { echo "missing $SRT; run demo/v2/narrate.py first" >&2; exit 1; }
# Temporary workspace removed automatically on script exit.
W=$(mktemp -d); trap 'rm -rf "$W"' EXIT

# Shared video and audio encoder flags so all segments have matching codec,
# pixel format, frame rate, timescale, and sample rate for lossless concat.
ENC_ARGS=(-c:v libx264 -preset medium -crf 18 -profile:v high -level 4.1 -pix_fmt yuv420p -r 30 -video_track_timescale 90000 -c:a aac -ar 48000 -ac 2 -b:a 160k)

# Caption appearance: white bold Noto Sans text, bottom-centered inside a
# semi-transparent dark box overlaid on the full 1080p frame.
STYLE="FontName=Noto Sans,FontSize=10,Bold=1,PrimaryColour=&H00FFFFFF,OutlineColour=&H60000000,BackColour=&H60000000,BorderStyle=3,Outline=6,Shadow=0,Alignment=2,MarginV=14,WrapStyle=0"
cp "$SRT" "$W/c.srt"

# 1. Encode the narrated demo with burned-in captions, a 0.4s video fade-in
#    from black at the start, and a 0.8s video fade-out to black at the end.
MD=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$MAIN")
MF=$(python3 -c "print(max(0, $MD - 0.8))")
ffmpeg -loglevel error -y -i "$MAIN" -filter_complex \
  "[0:v]subtitles=$W/c.srt:force_style='$STYLE',fps=30,fade=t=in:st=0:d=0.4,fade=t=out:st=$MF:d=0.8,format=yuv420p[v];[0:a]aresample=48000,aformat=channel_layouts=stereo[a]" \
  -map "[v]" -map "[a]" "${ENC_ARGS[@]}" "$W/main.mp4"

# 2. Encode the opening scaled to 1920x1080 at 30fps. When FEATURES is set,
#    take its first FEATURES_TRIM seconds and crossfade both video and audio
#    over XFADE_DUR seconds into INTRO, fading out over the final 1.0 second.
D=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$INTRO")
if [ -n "$FEATURES" ]; then
  [ -f "$FEATURES" ] || { echo "missing features clip: $FEATURES" >&2; exit 1; }
  OFFSET=$(python3 -c "print($FEATURES_TRIM - $XFADE_DUR)")
  TOTAL_OPEN=$(python3 -c "print($FEATURES_TRIM + $D - $XFADE_DUR)")
  F=$(python3 -c "print(max(0, $TOTAL_OPEN - 1))")
  ffmpeg -loglevel error -y -t "$FEATURES_TRIM" -i "$FEATURES" -i "$INTRO" -filter_complex \
    "[0:v]scale=1920:1080:flags=lanczos,fps=30,format=yuv420p,settb=AVTB[v0]; \
     [1:v]scale=1920:1080:flags=lanczos,fps=30,format=yuv420p,settb=AVTB[v1]; \
     [v0][v1]xfade=transition=fade:duration=$XFADE_DUR:offset=$OFFSET,fade=t=out:st=$F:d=1,format=yuv420p[v]; \
     [0:a]aresample=48000,aformat=channel_layouts=stereo[a0]; \
     [1:a]aresample=48000,aformat=channel_layouts=stereo[a1]; \
     [a0][a1]acrossfade=d=$XFADE_DUR:c1=tri:c2=tri,afade=t=out:st=$F:d=1[a]" \
    -map "[v]" -map "[a]" "${ENC_ARGS[@]}" "$W/intro.mp4"
else
  F=$(python3 -c "print(max(0, $D - 1))")
  ffmpeg -loglevel error -y -i "$INTRO" -filter_complex \
    "[0:v]scale=1920:1080:flags=lanczos,fps=30,fade=t=out:st=$F:d=1,format=yuv420p[v];[0:a]aresample=48000,aformat=channel_layouts=stereo,afade=t=out:st=$F:d=1[a]" \
    -map "[v]" -map "[a]" "${ENC_ARGS[@]}" "$W/intro.mp4"
fi

# Build the concat manifest starting with opening then main demo.
printf "file '%s'\nfile '%s'\n" "$W/intro.mp4" "$W/main.mp4" > "$W/list.txt"

# 3. If an outro path is provided, scale it to 1920x1080 at 30fps, fade picture
#    and audio in over the first 0.4s and out over the final 1.0s, and append it.
if [ -n "$OUTRO" ]; then
  [ -f "$OUTRO" ] || { echo "missing outro: $OUTRO" >&2; exit 1; }
  OD=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$OUTRO")
  OF=$(python3 -c "print(max(0, $OD - 1))")
  ffmpeg -loglevel error -y -i "$OUTRO" -filter_complex \
    "[0:v]scale=1920:1080:flags=lanczos,fps=30,fade=t=in:st=0:d=0.4,fade=t=out:st=$OF:d=1,format=yuv420p[v];[0:a]aresample=48000,aformat=channel_layouts=stereo,afade=t=in:st=0:d=0.4,afade=t=out:st=$OF:d=1[a]" \
    -map "[v]" -map "[a]" "${ENC_ARGS[@]}" "$W/outro.mp4"
  printf "file '%s'\n" "$W/outro.mp4" >> "$W/list.txt"
fi

# 4. Concatenate the encoded segments without re-encoding, then shift the soft
#    captions by the exact encoded intro length and mux everything together.
ffmpeg -loglevel error -y -f concat -safe 0 -i "$W/list.txt" -c copy "$W/joined.mp4"
D_ENC=$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$W/intro.mp4")
ffmpeg -loglevel error -y -itsoffset "$D_ENC" -i "$SRT" "$W/shifted.srt"
ffmpeg -loglevel error -y -i "$W/joined.mp4" -i "$W/shifted.srt" -map 0 -map 1 -c copy -c:s mov_text \
  -metadata:s:s:0 language=eng -movflags +faststart "$OUT"
cp "$W/shifted.srt" "${OUT%.mp4}.srt"
echo "final: $OUT ($(ffprobe -v error -show_entries format=duration -of csv=p=0 "$OUT")s)"
