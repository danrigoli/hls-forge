# hls-forge

Turn any video into **adaptive-bitrate HLS** (plus a faststart MP4) — from a one-liner CLI
or a drag-and-drop web UI that plays the result back instantly. It's a thin, readable
wrapper around `ffmpeg`/`ffprobe`; nothing is uploaded anywhere.

```bash
npx hls-forge transcode talk.mov -o out
#   transcoding [██████████████████████████████] 100%
# ✓ HLS written to /…/out
#   master playlist: out/master.m3u8
#   • 1080p (1920x1080, ~5192 kbps)
#   • 720p  (1280x720,  ~2928 kbps)
#   • 480p  (854x480,   ~1528 kbps)
#   mp4: out/video.mp4
```

## Why

A single MP4 is a pain to stream — it doesn't adapt to bandwidth and seeks poorly until
fully downloaded. HLS chops the video into short segments at several qualities so players
pick the right one on the fly. `hls-forge` derives a sensible bitrate ladder from your
source, never upscales, and writes a ready-to-host `master.m3u8`.

## Install

Requires [`ffmpeg`](https://ffmpeg.org/download.html) (with `ffprobe`) on your PATH.

```bash
npm install -g hls-forge      # or use npx, no install
```

## CLI

```bash
hls-forge transcode <input> [options]
  -o, --out <dir>           output directory (default: out)
  -r, --resolutions <list>  explicit heights, e.g. 1080,720,480
                            (default: a ladder derived from the source)
  -s, --segment <seconds>   HLS segment length (default: 6)
      --no-mp4              skip the faststart MP4
  -p, --preset <preset>     x264 preset (default: veryfast)

hls-forge probe <input>     # print resolution / duration / codec as JSON
hls-forge serve [dir]       # launch the web UI (default port 5050)
```

## Web UI

```bash
hls-forge serve              # → http://localhost:5050
```

Drag a video onto the page; it's transcoded locally and played back through
[hls.js](https://github.com/video-dev/hls.js), with the bitrate ladder shown as chips and
a one-click MP4 download. Self-host friendly — the server just shells out to ffmpeg and
serves the segments statically.

## Library

```ts
import { transcode, probe } from "hls-forge";

const info = await probe("input.mp4");
const result = await transcode("input.mp4", "out", {
  resolutions: [720, 480],
  segmentSeconds: 6,
  mp4: true,
  onProgress: (fraction, label) => console.log(label, Math.round(fraction * 100) + "%")
});
console.log(result.master); // out/master.m3u8
```

## How it works

1. `ffprobe` reads the source dimensions and duration.
2. The ladder (`src/ladder.ts`) is clamped to the source height so we never upscale.
3. Each rung runs one `ffmpeg` pass (`scale=-2:H`, H.264/AAC, fixed GOP for clean segment
   boundaries) emitting `<height>p/stream.m3u8` + `.ts` segments.
4. A `master.m3u8` is written with `BANDWIDTH`/`RESOLUTION` for each variant.
5. Progress is parsed from `ffmpeg -progress` and surfaced through `onProgress`.

## License

MIT — see [LICENSE](LICENSE).
