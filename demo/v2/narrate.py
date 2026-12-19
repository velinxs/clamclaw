#!/usr/bin/env python3
"""Adds TTS narration to the recorded demo, pausing the video where a line needs time.

    demo/v2/narrate.py [video.mp4] [out.mp4]

Reads demo/v2/narration.txt ("seconds|hold-or-over|text"). Speech comes from the
OpenAI speech API (OPENAI_API_KEY, or a proxy that injects it); clips are cached
by text, so re-runs only pay for changed lines. Needs ffmpeg and curl.
"""
import hashlib
import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
SRC = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "demo/clamclaw-v2-live.mp4"
OUT = Path(sys.argv[2]) if len(sys.argv) > 2 else ROOT / "demo/clamclaw-v2-narrated.mp4"
CACHE = Path(os.environ.get("TTS_CACHE", str(Path.home() / "clamclaw-demo/tts")))
VOICE = os.environ.get("VOICE", "marin")
STYLE = "Calm, clear narrator walking a developer through a live terminal demo. Natural pace, plain delivery, no hype."
GAP = 0.6  # silence after a held line before the video moves again
FPS = 30


def run(*args):
    subprocess.run(args, check=True)


def duration(path):
    out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(path)],
                         capture_output=True, text=True, check=True).stdout
    return float(out)


def speak(text):
    CACHE.mkdir(parents=True, exist_ok=True)
    clip = CACHE / (hashlib.sha256(f"{VOICE}|{STYLE}|{text}".encode()).hexdigest()[:16] + ".wav")
    if not clip.exists():
        body = json.dumps({"model": "gpt-4o-mini-tts", "voice": VOICE, "input": text,
                           "instructions": STYLE, "response_format": "wav"})
        run("curl", "-sSf", "https://api.openai.com/v1/audio/speech",
            "-H", f"Authorization: Bearer {os.environ.get('OPENAI_API_KEY', 'proxy-injected')}",
            "-H", "Content-Type: application/json", "--data-binary", body, "-o", str(clip))
    return clip


lines = []
for raw in (ROOT / "demo/v2/narration.txt").read_text().splitlines():
    if raw.strip() and not raw.startswith("#"):
        t, mode, text = raw.split("|", 2)
        lines.append((float(t), mode.strip(), text.strip(), speak(text.strip())))

src_len = duration(SRC)
work = Path(tempfile.mkdtemp())
pieces, cues = [], []  # pieces: ("play", a, b) | ("hold", t, seconds); cues: (output time, clip)
pos = out_t = busy = 0.0
captions = []  # (output time, seconds, text) for the .srt
for t, mode, text, clip in lines:
    t = min(t, src_len - 1 / FPS)
    if t > pos:
        pieces.append(("play", pos, t))
        out_t += t - pos
        pos = t
    if busy > out_t:  # the previous line is still talking: wait on this frame
        pieces.append(("hold", t, busy - out_t + 0.3))
        out_t = busy + 0.3
    d = duration(clip)
    cues.append((out_t, clip))
    captions.append((out_t, d, text))
    print(f"{out_t:6.1f}s  src {t:6.1f}s  {mode:4}  {d:4.1f}s  {text[:60]}")
    if mode == "hold":
        pieces.append(("hold", t, d + GAP))
        out_t += d + GAP
        busy = out_t
    else:
        busy = out_t + d + 0.3
if pos < src_len:
    pieces.append(("play", pos, src_len))
    out_t += src_len - pos
if busy > out_t:
    pieces.append(("hold", src_len - 1 / FPS, busy - out_t + 1.0))

enc = ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p", "-r", str(FPS), "-an"]
parts = []
for i, (kind, a, b) in enumerate(pieces):
    part = work / f"{i:03d}.mp4"
    if kind == "play":
        run("ffmpeg", "-loglevel", "error", "-y", "-ss", f"{a:.3f}", "-to", f"{b:.3f}", "-i", str(SRC), *enc, str(part))
    else:
        frame = work / f"{i:03d}.png"
        run("ffmpeg", "-loglevel", "error", "-y", "-ss", f"{a:.3f}", "-i", str(SRC), "-frames:v", "1", str(frame))
        run("ffmpeg", "-loglevel", "error", "-y", "-loop", "1", "-t", f"{b:.3f}", "-i", str(frame), *enc, str(part))
    parts.append(part)
(work / "list.txt").write_text("".join(f"file '{p}'\n" for p in parts))
video = work / "video.mp4"
run("ffmpeg", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", str(work / "list.txt"), "-c", "copy", str(video))

args, chain, labels = ["-i", str(video)], "", ""
for i, (at, clip) in enumerate(cues):
    args += ["-i", str(clip)]
    ms = int(at * 1000)
    chain += f"[{i + 1}:a]adelay={ms}|{ms}[a{i}];"
    labels += f"[a{i}]"
chain += f"{labels}amix=inputs={len(cues)}:normalize=0,apad[aout]"
run("ffmpeg", "-loglevel", "error", "-y", *args, "-filter_complex", chain, "-map", "0:v", "-map", "[aout]",
    "-c:v", "copy", "-c:a", "aac", "-b:a", "160k", "-shortest", "-movflags", "+faststart", str(OUT))

def srt_time(s):
    ms = int(round(s * 1000))
    return f"{ms // 3600000:02d}:{ms // 60000 % 60:02d}:{ms // 1000 % 60:02d},{ms % 1000:03d}"


def chunks(text, limit=76):
    """Split a narration line into caption-sized pieces at sentence, then clause, then word breaks."""
    import re
    out = []
    for sent in re.split(r"(?<=[.!?])\s+", text):
        parts = [sent] if len(sent) <= limit else re.split(r"(?<=[,:;])\s+", sent)
        for part in parts:
            while len(part) > limit:
                cut = part.rfind(" ", 0, limit)
                out.append(part[:cut])
                part = part[cut + 1:]
            if out and len(out[-1]) + len(part) + 1 <= limit and not out[-1].endswith((".", "!", "?")):
                out[-1] += " " + part
            else:
                out.append(part)
    return out


# Captions: each line's pieces share its spoken time in proportion to their length.
srt, n = [], 0
for at, d, text in captions:
    pieces = chunks(text)
    total = sum(len(p) for p in pieces)
    t = at
    for p in pieces:
        span = d * len(p) / total
        n += 1
        srt.append(f"{n}\n{srt_time(t)} --> {srt_time(t + span)}\n{p}\n")
        t += span
OUT.with_suffix(".srt").write_text("\n".join(srt))
print(f"narrated: {OUT} ({duration(OUT):.1f}s, source {src_len:.1f}s, {len(cues)} lines)")
