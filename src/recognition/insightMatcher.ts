/**
 * Sliding-window insight glyph recognizer (I0 / I1 / I2 / I3).
 * Uses shared-alignment luminance+desaturation+Sobel ZNCC against the official
 * insight-{1,2,3} masks and enforces Reverse: 1999 level-cap legality.
 */
import type { Field, Rect } from "./contract";
import {
  computeSobelMagnitude,
  sampleBilinearRGBA,
  type InsightMaskTemplate,
  type RgbaRaster,
} from "./visualPack";

export type InsightValue = 0 | 1 | 2 | 3;

const SCALES = [0.94, 1.0, 1.06] as const;
const DX_OFFSETS = [-0.024, -0.012, 0, 0.012, 0.024] as const;
const DY_OFFSETS = [-0.032, -0.016, 0, 0.016, 0.032] as const;

export function minLegalInsightForLevel(level: number | null): InsightValue {
  if (level === null) return 0;
  if (level > 50) return 3;
  if (level > 40) return 2;
  if (level > 30) return 1;
  return 0;
}

export function recognizeCardInsight(
  raster: RgbaRaster,
  frame: Rect,
  masks: readonly InsightMaskTemplate[],
  options: { levelHint?: number | null; maxInsight?: 2 | 3; yShiftWu?: number } = {},
): Field<InsightValue> {
  if (masks.length === 0) {
    return { unresolved: true, reason: "low-confidence", candidates: [], sources: [] };
  }

  const cardW = frame.w * raster.width;
  const cardX = frame.x * raster.width;
  const cardBottom = (frame.y + frame.h) * raster.height;

  const yShift = options.yShiftWu ?? 0;
  const nomX = cardX + 0.362 * cardW;
  const nomW = 0.276 * cardW;
  const nomY = cardBottom - (0.727 + yShift) * cardW;
  const nomH = 0.232 * cardW;

  const mw = masks[0]!.width;
  const mh = masks[0]!.height;
  const patch = new Float32Array(mw * mh);

  const minLegal = minLegalInsightForLevel(options.levelHint ?? null);
  const maxLegal = options.maxInsight ?? 3;

  if (minLegal === 3 && maxLegal === 3) {
    return { value: 3, confidence: 0.95 };
  }

  let bestJointMax = -1;
  let bestAtJointPos: Array<{ lv: 1 | 2 | 3; score: number; brightDiff: number }> = [
    { lv: 1, score: -1, brightDiff: 0 },
    { lv: 2, score: -1, brightDiff: 0 },
    { lv: 3, score: -1, brightDiff: 0 },
  ];
  const bestIndependent: Record<1 | 2 | 3, { score: number; brightDiff: number }> = {
    1: { score: -1, brightDiff: 0 },
    2: { score: -1, brightDiff: 0 },
    3: { score: -1, brightDiff: 0 },
  };

  for (const sc of SCALES) {
    const bw = nomW * sc;
    const bh = nomH * sc;
    const cx0 = nomX + (nomW - bw) / 2;
    const cy0 = nomY + (nomH - bh) / 2;
    for (const dx of DX_OFFSETS) {
      for (const dy of DY_OFFSETS) {
        const rx = cx0 + dx * cardW;
        const ry = cy0 + dy * cardW;
        let sum = 0;
        for (let y = 0; y < mh; y++) {
          const py = ry + ((y + 0.5) / mh) * bh;
          for (let x = 0; x < mw; x++) {
            const px = rx + ((x + 0.5) / mw) * bw;
            const [r, g, b] = sampleBilinearRGBA(raster, px, py);
            const v = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
            const sat = (Math.max(r, g, b) - Math.min(r, g, b)) / 255;
            const val = v - 0.35 * sat;
            patch[y * mw + x] = val;
            sum += val;
          }
        }
        const mean = sum / (mw * mh);
        let sq = 0;
        for (let i = 0; i < patch.length; i++) {
          const d = patch[i]! - mean;
          sq += d * d;
        }
        const pNorm = Math.sqrt(sq);
        if (pNorm < 1e-4) continue;
        const pSob = computeSobelMagnitude(patch, mw, mh);

        const posScores: Array<{ lv: 1 | 2 | 3; score: number; brightDiff: number }> = [];
        let posMax = -1;
        for (const m of masks) {
          let dot = 0;
          let edgeDot = 0;
          let fgSum = 0;
          let fgN = 0;
          let bgSum = 0;
          let bgN = 0;
          for (let i = 0; i < patch.length; i++) {
            dot += (patch[i]! - mean) * (m.vals[i]! - m.mean);
            edgeDot += (pSob.mag[i]! - pSob.mean) * (m.edges[i]! - m.edgeMean);
            if (m.vals[i]! > 0.5) {
              fgSum += patch[i]!;
              fgN++;
            } else {
              bgSum += patch[i]!;
              bgN++;
            }
          }
          const lumaNcc = dot / (pNorm * m.norm);
          const edgeNcc = pSob.norm > 1e-4 ? edgeDot / (pSob.norm * m.edgeNorm) : 0;
          const brightDiff = fgN > 0 && bgN > 0 ? fgSum / fgN - bgSum / bgN : 0;
          const combined = 0.6 * lumaNcc + 0.4 * edgeNcc;
          posScores.push({ lv: m.level, score: combined, brightDiff });
          if (combined > posMax) posMax = combined;
          if (combined > bestIndependent[m.level].score) {
            bestIndependent[m.level] = { score: combined, brightDiff };
          }
        }
        if (posMax > bestJointMax) {
          bestJointMax = posMax;
          bestAtJointPos = posScores;
        }
      }
    }
  }

  const legal = ([1, 2, 3] as const)
    .filter((lv) => lv >= minLegal && lv <= maxLegal)
    .map((lv) => {
      const joint = bestAtJointPos.find((x) => x.lv === lv)!;
      const indep = bestIndependent[lv];
      return {
        lv,
        score: 0.5 * joint.score + 0.5 * indep.score,
        brightDiff: indep.brightDiff,
      };
    })
    .sort((a, b) => b.score - a.score);

  const top = legal[0];
  if (!top) {
    return { unresolved: true, reason: "legality-conflict", candidates: [], sources: [] };
  }

  const candidates: Array<{ value: InsightValue; confidence: number }> = legal.map((item) => ({
    value: item.lv,
    confidence: Math.max(0, Math.min(1, item.score)),
  }));

  if (minLegal === 0 && (top.score < 0.40 || top.brightDiff < 0.03)) {
    const zeroConf = Math.max(0.5, Math.min(1, 1 - Math.max(0, top.score)));
    if (top.score >= 0.34 && top.brightDiff >= 0.02) {
      // Borderline bright-background glyph: mark unresolved so user can confirm in 1 click
      return {
        unresolved: true,
        reason: "low-confidence",
        candidates: [{ value: 0, confidence: zeroConf }, ...candidates],
        sources: [],
      };
    }
    return { value: 0, confidence: zeroConf };
  }

  const second = legal[1];
  const margin = second ? top.score - second.score : 0.3;
  if (top.score < 0.44 || margin < 0.035) {
    return {
      unresolved: true,
      reason: margin < 0.035 ? "ambiguous-candidates" : "low-confidence",
      candidates,
      sources: [],
    };
  }

  return { value: top.lv, confidence: Math.max(0, Math.min(1, top.score)) };
}
