/**
 * Adaptive bottom 5-segment portray bar recognizer (P0–P5).
 * In Reverse: 1999, P0 cards render no segment bar (deltas stay small),
 * while P1–P5 cards render bright lit segments (+55..+125) and dark unlit segments (-45..-100).
 */
import type { Field, Rect } from "./contract";
import { sampleBilinearRGBA, type RgbaRaster } from "./visualPack";

export type PortrayValue = 0 | 1 | 2 | 3 | 4 | 5;

const ACTIVE_DELTA_THRESHOLD = 52;

function luma(r: number, g: number, b: number): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function recognizeCardPortray(raster: RgbaRaster, frame: Rect): Field<PortrayValue> {
  const cardW = frame.w * raster.width;
  const cardX = frame.x * raster.width;
  const cardBottom = (frame.y + frame.h) * raster.height;

  if (cardBottom > raster.height + 0.02 * raster.height) {
    return { unresolved: true, reason: "low-confidence", candidates: [], sources: [] };
  }

  const xStart = cardX + 0.105 * cardW;
  const stripW = 0.775 * cardW;
  const slotW = stripW / 5;

  let bestEnergy = -1;
  let bestDeltas: number[] = [0, 0, 0, 0, 0];

  for (let yWu = 0.022; yWu <= 0.075; yWu += 0.004) {
    const cy = cardBottom - yWu * cardW;
    const aboveY = cardBottom - (yWu + 0.022) * cardW;
    const belowY = cardBottom - Math.max(0.005, yWu - 0.02) * cardW;
    if (cy < 1 || cy >= raster.height - 1) continue;

    const segLumas: number[] = [];
    const bgLumas: number[] = [];
    const gapLumas: number[] = [];

    for (let s = 0; s < 5; s++) {
      let sum = 0;
      let bgSum = 0;
      const sx0 = xStart + (s + 0.22) * slotW;
      const sx1 = xStart + (s + 0.78) * slotW;
      for (let t = 0; t <= 6; t++) {
        const px = sx0 + (t / 6) * (sx1 - sx0);
        const [r, g, b] = sampleBilinearRGBA(raster, px, cy);
        sum += luma(r, g, b);
        const [ra, ga, ba] = sampleBilinearRGBA(raster, px, aboveY);
        const [rb, gb, bb] = sampleBilinearRGBA(raster, px, belowY);
        bgSum += (luma(ra, ga, ba) + luma(rb, gb, bb)) / 2;
      }
      segLumas.push(sum / 7);
      bgLumas.push(bgSum / 7);
    }

    for (let g = 0; g < 4; g++) {
      const gx = xStart + (g + 1) * slotW;
      const [r, gr, b] = sampleBilinearRGBA(raster, gx, cy);
      gapLumas.push(luma(r, gr, b));
    }

    const meanGap = gapLumas.reduce((a, b) => a + b, 0) / gapLumas.length;
    const deltas = segLumas.map((sl, idx) => sl - (0.5 * meanGap + 0.5 * bgLumas[idx]!));
    const energy = deltas.reduce((acc, d) => acc + Math.abs(d), 0) / 5;
    if (energy > bestEnergy) {
      bestEnergy = energy;
      bestDeltas = deltas;
    }
  }

  const active = bestDeltas.map((d) => d >= ACTIVE_DELTA_THRESHOLD);
  const firstInactive = active.findIndex((isLit) => !isLit);
  const leftRun = firstInactive === -1 ? 5 : firstInactive;
  const nonContiguous = active.slice(leftRun + 1).some(Boolean);

  if (nonContiguous) {
    return {
      unresolved: true,
      reason: "low-confidence",
      candidates: [{ value: leftRun as PortrayValue, confidence: 0.4 }],
      sources: [],
    };
  }

  // Confidence based on margin away from threshold
  const minDist = Math.min(...bestDeltas.map((d) => Math.abs(d - ACTIVE_DELTA_THRESHOLD)));
  const confidence = Math.max(0.5, Math.min(1, 0.7 + minDist / 100));

  return { value: leftRun as PortrayValue, confidence };
}
