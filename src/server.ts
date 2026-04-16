import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import express from "express";
import multer from "multer";
import { transcode } from "./ffmpeg.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// web/ sits next to dist/ in the published package and next to src/ in dev.
const webDir = fs.existsSync(path.join(__dirname, "..", "web"))
  ? path.join(__dirname, "..", "web")
  : path.join(process.cwd(), "web");

const port = Number(process.env.HLS_FORGE_PORT ?? 5050);
const workRoot = path.resolve(process.env.HLS_FORGE_WORK ?? "uploads");
fs.mkdirSync(workRoot, { recursive: true });

const upload = multer({ dest: path.join(workRoot, "_incoming") });
const app = express();

app.use(express.static(webDir));
// Transcoded jobs are served from /hls/<jobId>/...
app.use("/hls", express.static(workRoot));

app.post("/api/transcode", upload.single("video"), async (req, res) => {
  if (!req.file) {
    res.status(400).json({ error: "No video uploaded." });
    return;
  }

  const jobId = path.basename(req.file.path);
  const outDir = path.join(workRoot, jobId, "hls");

  try {
    const result = await transcode(req.file.path, outDir, { mp4: true });
    fs.promises.unlink(req.file.path).catch(() => {});
    res.json({
      master: `/hls/${jobId}/hls/master.m3u8`,
      mp4: result.mp4 ? `/hls/${jobId}/hls/${path.basename(result.mp4)}` : null,
      renditions: result.renditions.map((r) => ({ height: r.height, width: r.width }))
    });
  } catch (error) {
    res.status(500).json({ error: error instanceof Error ? error.message : String(error) });
  }
});

const serveDir = process.env.HLS_FORGE_SERVE_DIR;
if (serveDir) {
  app.use("/existing", express.static(serveDir));
  console.log(`Serving existing output at http://localhost:${port}/existing/master.m3u8`);
}

app.listen(port, () => {
  console.log(`hls-forge web UI on http://localhost:${port}`);
});
