/**
 * Alpha-masked Gray + Chroma ZNCC matcher for Reverse: 1999 Psychubes.
 * Uses a stride-2 dense coarse grid (zero blind spots across scale/dx/dy) followed
 * by full-resolution local refinement around the top-10 shortlist.
 */
import type { Field, Rect } from "./contract";
import {
  sampleBilinearRGBA,
  type PsychubePack,
  type PsychubeTemplate,
  type RgbaRaster,
} from "./visualPack";

const RELIABLE_SCORE = 0.54;
const RELIABLE_MARGIN = 0.065;

export interface PsychubeCandidate {
  id: string;
  score: number;
}

interface ExtractedPsyPatch {
  gray: Float32Array;
  rg: Float32Array;
  bg: Float32Array;
  vis: Uint8Array;
}

// Dense coarse grid (step <= 0.08 in x, <= 0.09 in y, covering scale 1.10..2.18)
// Scored at stride 2 (~4x faster) so no off-center or zoomed icon falls into a blind spot.
const COARSE_GEOMS: ReadonlyArray<[number, number, number]> = (() => {
  const out: Array<[number, number, number]> = [];
  for (const sc of [1.12, 1.32, 1.56, 1.84, 2.16]) {
    for (const dx of [-0.18, -0.10, -0.02, 0.06, 0.14]) {
      for (const dy of [-0.14, -0.05, 0.04, 0.14, 0.26]) {
        out.push([sc, dx, dy]);
      }
    }
  }
  return out;
})();

function extractPsyPatch(
  raster: RgbaRaster,
  fx0: number,
  fy0: number,
  fw: number,
  fh: number,
  pw: number,
  ph: number,
  sc: number,
  dx: number,
  dy: number,
  stride = 1,
): ExtractedPsyPatch {
  const pixelCount = pw * ph;
  const gray = new Float32Array(pixelCount);
  const rg = new Float32Array(pixelCount);
  const bg = new Float32Array(pixelCount);
  const vis = new Uint8Array(pixelCount);

  const cx = fx0 + fw * (0.5 + dx);
  const cy = fy0 + fh * (0.5 + dy);
  const tw = fw * sc;
  const th = (tw * ph) / pw;

  for (let y = 0; y < ph; y += stride) {
    const py = cy + ((y + 0.5) / ph - 0.5) * th;
    const relY = (py - fy0) / fh;
    if (relY < 0.02 || relY > 0.98) continue;
    for (let x = 0; x < pw; x += stride) {
      const px = cx + ((x + 0.5) / pw - 0.5) * tw;
      const relX = (px - fx0) / fw;
      if (relX < 0.02 || relX > 0.98) continue;
      // Ignore top-left amplification number and top-right lock icon
      if (relY < 0.34 && (relX < 0.24 || relX > 0.78)) continue;
      const idx = y * pw + x;
      const [r, g, b] = sampleBilinearRGBA(raster, px, py);
      gray[idx] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      rg[idx] = r - g;
      bg[idx] = b - g;
      vis[idx] = 1;
    }
  }
  return { gray, rg, bg, vis };
}

function scorePsyPatch(
  p: ExtractedPsyPatch,
  tpl: PsychubeTemplate,
  pw: number,
  ph: number,
  stride = 1,
): number {
  let n = 0;
  let sGA = 0, sGB = 0, sRGA = 0, sRGB = 0, sBGA = 0, sBGB = 0;
  for (let y = 0; y < ph; y += stride) {
    const row = y * pw;
    for (let x = 0; x < pw; x += stride) {
      const i = row + x;
      if (!tpl.mask[i] || !p.vis[i]) continue;
      sGA += p.gray[i]!; sGB += tpl.gray[i]!;
      sRGA += p.rg[i]!; sRGB += tpl.rg[i]!;
      sBGA += p.bg[i]!; sBGB += tpl.bg[i]!;
      n++;
    }
  }
  const minSamples = (tpl.validCount / (stride * stride)) * 0.32;
  if (n < minSamples) return -1;

  const mGA = sGA / n, mGB = sGB / n;
  const mRGA = sRGA / n, mRGB = sRGB / n;
  const mBGA = sBGA / n, mBGB = sBGB / n;
  let gCov = 0, gVA = 0, gVB = 0;
  let cCov = 0, cVA = 0, cVB = 0;
  for (let y = 0; y < ph; y += stride) {
    const row = y * pw;
    for (let x = 0; x < pw; x += stride) {
      const i = row + x;
      if (!tpl.mask[i] || !p.vis[i]) continue;
      const dgA = p.gray[i]! - mGA;
      const dgB = tpl.gray[i]! - mGB;
      gCov += dgA * dgB; gVA += dgA * dgA; gVB += dgB * dgB;
      const drA = p.rg[i]! - mRGA;
      const drB = tpl.rg[i]! - mRGB;
      const dbA = p.bg[i]! - mBGA;
      const dbB = tpl.bg[i]! - mBGB;
      cCov += drA * drB + dbA * dbB;
      cVA += drA * drA + dbA * dbA;
      cVB += drB * drB + dbB * dbB;
    }
  }
  const gNcc = Math.sqrt(gVA * gVB) > 1e-5 ? gCov / Math.sqrt(gVA * gVB) : 0;
  const cNcc = Math.sqrt(cVA * cVB) > 1e-5 ? cCov / Math.sqrt(cVA * cVB) : 0;
  return 0.55 * gNcc + 0.45 * cNcc;
}

export function matchPsychubeCard(
  raster: RgbaRaster,
  frame: Rect,
  pack: PsychubePack,
): Field<string> {
  const { width: pw, height: ph, templates } = pack;
  const fx0 = frame.x * raster.width;
  const fw = frame.w * raster.width;
  const fy0 = frame.y * raster.height;
  const fh = frame.h * raster.height * 0.80;

  // Dense coarse search at stride 2
  const cPatches = COARSE_GEOMS.map(([sc, dx, dy]) =>
    extractPsyPatch(raster, fx0, fy0, fw, fh, pw, ph, sc, dx, dy, 2),
  );
  const coarse = templates
    .map((tpl) => {
      let best = -1;
      let bestGeom = COARSE_GEOMS[0]!;
      for (let k = 0; k < cPatches.length; k++) {
        const s = scorePsyPatch(cPatches[k]!, tpl, pw, ph, 2);
        if (s > best) {
          best = s;
          bestGeom = COARSE_GEOMS[k]!;
        }
      }
      return { tpl, score: best, bestGeom };
    })
    .sort((a, b) => b.score - a.score);

  // Full-resolution refinement around each shortlisted candidate's best coarse pose
  const shortlist = coarse.slice(0, 16);
  const refined = shortlist
    .map(({ tpl, bestGeom }) => {
      const [bsc, bdx, bdy] = bestGeom;
      let best = -1;
      for (const sc of [bsc - 0.10, bsc, bsc + 0.10]) {
        for (const dx of [bdx - 0.04, bdx, bdx + 0.04]) {
          for (const dy of [bdy - 0.04, bdy, bdy + 0.04]) {
            const p = extractPsyPatch(raster, fx0, fy0, fw, fh, pw, ph, sc, dx, dy, 1);
            const s = scorePsyPatch(p, tpl, pw, ph, 1);
            if (s > best) best = s;
          }
        }
      }
      return { value: tpl.id, confidence: Math.max(0, Math.min(1, best)) };
    })
    .sort((a, b) => b.confidence - a.confidence);

  const top = refined[0];
  const second = refined[1];
  const candidates = refined.slice(0, 5);
  if (!top || top.confidence < RELIABLE_SCORE) {
    return { unresolved: true, reason: "low-confidence", candidates, sources: [] };
  }
  const margin = top.confidence - (second?.confidence ?? 0);
  if (margin < RELIABLE_MARGIN) {
    return { unresolved: true, reason: "ambiguous-candidates", candidates, sources: [] };
  }
  return { value: top.value, confidence: top.confidence };
}
