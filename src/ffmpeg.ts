import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { DEFAULT_LADDER, ladderFromHeights, selectLadder, type Rung } from "./ladder.js";

export type ProbeResult = {
  width: number;
  height: number;
  durationSeconds: number;
  codec: string;
};

export type TranscodeOptions = {
  /** Explicit output heights. When omitted, an adaptive ladder is derived from the source. */
  resolutions?: number[];
  /** Target HLS segment length, in seconds. */
  segmentSeconds?: number;
  /** Also emit a faststart MP4 alongside the HLS output. */
  mp4?: boolean;
  /** x264 preset (speed/quality trade-off). */
  preset?: string;
  /** Progress callback, 0..1, called as each rendition advances. */
  onProgress?: (fraction: number, label: string) => void;
};

export type TranscodeResult = {
  outDir: string;
  master: string;
  renditions: Array<{ height: number; width: number; playlist: string; bandwidth: number }>;
  mp4?: string;
};

class FfmpegError extends Error {}

function which(bin: string): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = spawn(bin, ["-version"]);
    probe.on("error", () => resolve(false));
    probe.on("close", (code) => resolve(code === 0));
  });
}

/** Throw a friendly error if ffmpeg/ffprobe aren't on PATH. */
export async function assertFfmpegAvailable(): Promise<void> {
  const [ff, fp] = await Promise.all([which("ffmpeg"), which("ffprobe")]);
  if (!ff || !fp) {
    throw new FfmpegError(
      "ffmpeg and ffprobe must be installed and on your PATH. See https://ffmpeg.org/download.html"
    );
  }
}

export async function probe(input: string): Promise<ProbeResult> {
  if (!fs.existsSync(input)) {
    throw new FfmpegError(`Input not found: ${input}`);
  }

  const args = [
    "-v",
    "error",
    "-print_format",
    "json",
    "-show_format",
    "-show_streams",
    input
  ];

  const json = await run("ffprobe", args, { capture: true });
  const parsed = JSON.parse(json) as any;
  const video = (parsed.streams ?? []).find((s: any) => s.codec_type === "video");
  if (!video) {
    throw new FfmpegError("No video stream found in input.");
  }

  const duration = Number(parsed.format?.duration ?? video.duration ?? 0);
  return {
    width: Number(video.width ?? 0),
    height: Number(video.height ?? 0),
    durationSeconds: Number.isFinite(duration) ? duration : 0,
    codec: String(video.codec_name ?? "unknown")
  };
}

/** Width that preserves aspect ratio for a target height, rounded to an even number. */
function evenWidth(srcWidth: number, srcHeight: number, targetHeight: number): number {
  if (!srcWidth || !srcHeight) {
    return targetHeight * 16 / 9; // fall back to 16:9
  }
  const w = Math.round((srcWidth * targetHeight) / srcHeight);
  return w % 2 === 0 ? w : w + 1;
}

async function transcodeRendition(
  input: string,
  outDir: string,
  rung: Rung,
  width: number,
  segmentSeconds: number,
  preset: string,
  durationSeconds: number,
  onProgress?: (fraction: number) => void
): Promise<void> {
  const dir = path.join(outDir, `${rung.height}p`);
  await fs.promises.mkdir(dir, { recursive: true });

  const maxrate = Math.round(rung.videoKbps * 1.07);
  const bufsize = rung.videoKbps * 2;

  const args = [
    "-y",
    "-i",
    input,
    "-vf",
    `scale=-2:${rung.height}`,
    "-c:v",
    "libx264",
    "-profile:v",
    "main",
    "-pix_fmt",
    "yuv420p",
    "-preset",
    preset,
    "-b:v",
    `${rung.videoKbps}k`,
    "-maxrate",
    `${maxrate}k`,
    "-bufsize",
    `${bufsize}k`,
    "-g",
    "48",
    "-keyint_min",
    "48",
    "-sc_threshold",
    "0",
    "-c:a",
    "aac",
    "-b:a",
    `${rung.audioKbps}k`,
    "-ac",
    "2",
    "-hls_time",
    String(segmentSeconds),
    "-hls_playlist_type",
    "vod",
    "-hls_segment_filename",
    path.join(dir, "seg_%03d.ts"),
    path.join(dir, "stream.m3u8")
  ];

  await run("ffmpeg", args, { durationSeconds, onProgress });
  void width;
}

async function transcodeMp4(
  input: string,
  outPath: string,
  preset: string,
  durationSeconds: number,
  onProgress?: (fraction: number) => void
): Promise<void> {
  const args = [
    "-y",
    "-i",
    input,
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-preset",
    preset,
    "-crf",
    "20",
    "-c:a",
    "aac",
    "-b:a",
    "192k",
    "-movflags",
    "+faststart",
    outPath
  ];
  await run("ffmpeg", args, { durationSeconds, onProgress });
}

function writeMaster(outDir: string, renditions: TranscodeResult["renditions"]): string {
  const lines = ["#EXTM3U", "#EXT-X-VERSION:3"];
  for (const r of renditions) {
    lines.push(`#EXT-X-STREAM-INF:BANDWIDTH=${r.bandwidth},RESOLUTION=${r.width}x${r.height}`);
    lines.push(r.playlist);
  }
  const master = path.join(outDir, "master.m3u8");
  fs.writeFileSync(master, lines.join("\n") + "\n");
  return master;
}

export async function transcode(
  input: string,
  outDir: string,
  options: TranscodeOptions = {}
): Promise<TranscodeResult> {
  await assertFfmpegAvailable();
  const info = await probe(input);

  const segmentSeconds = options.segmentSeconds ?? 6;
  const preset = options.preset ?? "veryfast";
  const ladder =
    options.resolutions && options.resolutions.length > 0
      ? ladderFromHeights(options.resolutions)
      : selectLadder(info.height, DEFAULT_LADDER);

  await fs.promises.mkdir(outDir, { recursive: true });

  // Each rendition + an optional MP4 are equal "steps" for the overall progress bar.
  const steps = ladder.length + (options.mp4 ? 1 : 0);
  let completed = 0;
  const stepProgress = (fraction: number, label: string): void => {
    options.onProgress?.((completed + fraction) / steps, label);
  };

  const renditions: TranscodeResult["renditions"] = [];
  for (const rung of ladder) {
    const width = evenWidth(info.width, info.height, rung.height);
    await transcodeRendition(input, outDir, rung, width, segmentSeconds, preset, info.durationSeconds, (f) =>
      stepProgress(f, `${rung.height}p`)
    );
    renditions.push({
      height: rung.height,
      width,
      playlist: `${rung.height}p/stream.m3u8`,
      bandwidth: (rung.videoKbps + rung.audioKbps) * 1000
    });
    completed += 1;
  }

  let mp4: string | undefined;
  if (options.mp4) {
    mp4 = path.join(outDir, "video.mp4");
    await transcodeMp4(input, mp4, preset, info.durationSeconds, (f) => stepProgress(f, "mp4"));
    completed += 1;
  }

  const master = writeMaster(outDir, renditions);
  options.onProgress?.(1, "done");
  return { outDir, master, renditions, mp4 };
}

type RunOptions = {
  capture?: boolean;
  durationSeconds?: number;
  onProgress?: (fraction: number) => void;
};

/** Spawn a process, optionally capturing stdout or parsing ffmpeg -progress for a percentage. */
function run(bin: string, args: string[], opts: RunOptions = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const useProgress = bin === "ffmpeg" && opts.durationSeconds && opts.durationSeconds > 0;
    // `-progress`/`-nostats` are global options and must precede the output file.
    const finalArgs = useProgress ? ["-progress", "pipe:1", "-nostats", ...args] : args;
    const child = spawn(bin, finalArgs);

    let out = "";
    let err = "";

    child.stdout.on("data", (chunk: Buffer) => {
      const text = chunk.toString();
      if (opts.capture) {
        out += text;
      }
      if (useProgress && opts.onProgress) {
        for (const line of text.split("\n")) {
          const m = line.match(/^out_time_us=(\d+)/);
          if (m) {
            const seconds = Number(m[1]) / 1_000_000;
            const fraction = Math.min(0.999, seconds / (opts.durationSeconds as number));
            opts.onProgress(fraction);
          }
        }
      }
    });

    child.stderr.on("data", (chunk: Buffer) => {
      err += chunk.toString();
    });

    child.on("error", (e) => reject(new FfmpegError(`${bin} failed to start: ${e.message}`)));
    child.on("close", (code) => {
      if (code === 0) {
        resolve(out);
      } else {
        reject(new FfmpegError(`${bin} exited with code ${code}\n${err.trim().split("\n").slice(-5).join("\n")}`));
      }
    });
  });
}
