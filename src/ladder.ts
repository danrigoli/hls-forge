/**
 * Adaptive-bitrate ladder. Each rung is a target output height with sensible
 * H.264/AAC bitrates. The ladder is clamped so we never upscale past the source.
 */
export type Rung = {
  height: number;
  /** Video bitrate target, in kbps. */
  videoKbps: number;
  /** Audio bitrate target, in kbps. */
  audioKbps: number;
};

export const DEFAULT_LADDER: Rung[] = [
  { height: 1080, videoKbps: 5000, audioKbps: 192 },
  { height: 720, videoKbps: 2800, audioKbps: 128 },
  { height: 480, videoKbps: 1400, audioKbps: 128 },
  { height: 360, videoKbps: 800, audioKbps: 96 }
];

/**
 * Pick the rungs that make sense for a given source height. We keep every rung
 * at or below the source, and always keep at least the smallest rung so even a
 * tiny clip produces a valid ladder.
 */
export function selectLadder(sourceHeight: number, ladder: Rung[] = DEFAULT_LADDER): Rung[] {
  const sorted = [...ladder].sort((a, b) => b.height - a.height);
  const within = sorted.filter((r) => r.height <= sourceHeight);
  if (within.length > 0) {
    return within;
  }
  // Source is smaller than our smallest rung — just transcode at the smallest.
  return [sorted[sorted.length - 1]];
}

/** Build a ladder from an explicit list of heights (e.g. from a --resolutions flag). */
export function ladderFromHeights(heights: number[]): Rung[] {
  return heights
    .filter((h) => Number.isFinite(h) && h > 0)
    .sort((a, b) => b - a)
    .map((height) => {
      const match = DEFAULT_LADDER.find((r) => r.height === height);
      if (match) {
        return match;
      }
      // Interpolate a reasonable bitrate for non-standard heights (~roughly 4.3 kbps/line).
      const videoKbps = Math.max(300, Math.round(height * height * 0.0042));
      return { height, videoKbps, audioKbps: height >= 720 ? 128 : 96 };
    });
}
