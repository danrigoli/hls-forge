#!/usr/bin/env node
import path from "node:path";
import process from "node:process";
import { Command } from "commander";
import { probe, transcode } from "./ffmpeg.js";

const program = new Command();

program
  .name("hls-forge")
  .description("Transcode any video into adaptive-bitrate HLS (and a shareable MP4).")
  .version("0.1.0");

program
  .command("probe")
  .description("Print resolution, duration and codec for a video.")
  .argument("<input>", "path to the source video")
  .action(async (input: string) => {
    try {
      const info = await probe(input);
      console.log(JSON.stringify(info, null, 2));
    } catch (error) {
      fail(error);
    }
  });

program
  .command("transcode", { isDefault: true })
  .description("Transcode a video into an HLS bitrate ladder.")
  .argument("<input>", "path to the source video")
  .option("-o, --out <dir>", "output directory", "out")
  .option(
    "-r, --resolutions <list>",
    "comma-separated output heights (e.g. 1080,720,480); default derives a ladder from the source"
  )
  .option("-s, --segment <seconds>", "HLS segment length in seconds", "6")
  .option("--no-mp4", "skip the faststart MP4 output")
  .option("-p, --preset <preset>", "x264 preset", "veryfast")
  .action(async (input: string, opts: Record<string, any>) => {
    try {
      const outDir = path.resolve(opts.out);
      const resolutions = opts.resolutions
        ? String(opts.resolutions)
            .split(",")
            .map((s: string) => Number.parseInt(s.trim(), 10))
            .filter((n: number) => Number.isFinite(n))
        : undefined;

      const bar = makeProgressBar();
      const result = await transcode(input, outDir, {
        resolutions,
        segmentSeconds: Number.parseInt(opts.segment, 10) || 6,
        mp4: opts.mp4 !== false,
        preset: opts.preset,
        onProgress: (fraction, label) => bar.update(fraction, label)
      });
      bar.done();

      console.log(`\n✓ HLS written to ${result.outDir}`);
      console.log(`  master playlist: ${path.relative(process.cwd(), result.master)}`);
      for (const r of result.renditions) {
        console.log(`  • ${r.height}p (${r.width}x${r.height}, ~${Math.round(r.bandwidth / 1000)} kbps)`);
      }
      if (result.mp4) {
        console.log(`  mp4: ${path.relative(process.cwd(), result.mp4)}`);
      }
      console.log(`\nPlay it:  npx hls-forge serve ${path.relative(process.cwd(), result.outDir)}`);
    } catch (error) {
      fail(error);
    }
  });

program
  .command("serve")
  .description("Start the drag-and-drop web UI (upload → transcode → play).")
  .option("-p, --port <port>", "port to listen on", "5050")
  .argument("[dir]", "optionally serve an existing output directory")
  .action(async (dir: string | undefined, opts: Record<string, any>) => {
    process.env.HLS_FORGE_PORT = String(opts.port);
    if (dir) {
      process.env.HLS_FORGE_SERVE_DIR = path.resolve(dir);
    }
    await import("./server.js");
  });

program.parseAsync(process.argv);

function fail(error: unknown): never {
  console.error(`\n✗ ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}

function makeProgressBar(): { update: (f: number, label: string) => void; done: () => void } {
  let last = -1;
  return {
    update(fraction: number, label: string) {
      const pct = Math.floor(fraction * 100);
      if (pct === last) {
        return;
      }
      last = pct;
      const filled = Math.round(fraction * 30);
      const bar = "█".repeat(filled) + "░".repeat(30 - filled);
      process.stdout.write(`\r  transcoding [${bar}] ${pct}%  ${label.padEnd(6)}`);
    },
    done() {
      process.stdout.write("\r" + " ".repeat(60) + "\r");
    }
  };
}
