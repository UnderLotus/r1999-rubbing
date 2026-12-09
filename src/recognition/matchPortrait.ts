/**
 * Language-agnostic visual matcher for Reverse: 1999 character cards.
 * Matches each detected CardFrame directly against the 404 alpha-masked vertical portraits
 * to identify both Character Base ID and Skin Variant ID in a single ~5ms pass.
 */
import type { Rect } from "./contract";
import {
  sampleBilinearRGBA,
  type PortraitPack,
  type PortraitTemplate,
  type RgbaRaster,
} from "./visualPack";

const PORTRAIT_ASPECT = 524 / 228;
const VIEWPORT_TOP_NORM = 0.112;

const RELIABLE_SCORE = 0.68;
const RELIABLE_MARGIN = 0.06;
const SKIN_MARGIN = 0.04;

export interface PortraitCandidate {
  variantId: string;
  charId: string;
  score: number;
  ncc: number;
  overlapFrac: number;
}

export interface PortraitMatchResult {
  charId: string | null;
  variantId: string | null;
  charConfidence: number;
  variantConfidence: number;
  charStatus: "resolved" | "ambiguous" | "low-confidence";
  variantStatus: "resolved" | "ambiguous" | "low-confidence";
  candidates: PortraitCandidate[];
}

interface ExtractedPatch {
  rgb: Float32Array;
  visible: Uint8Array;
}

function extractPatch(
  raster: RgbaRaster,
  frame: Rect,
  pack: PortraitPack,
  fullCardHPx: number,
  visTopPx: number,
  visBottomPx: number,
  shiftX: number,
  shiftY: number,
): ExtractedPatch {
  const { width: fpW, height: fpH, yStart, yEnd } = pack;
  const rgb = new Float32Array(fpW * fpH * 3);
  const visible = new Uint8Array(fpW * fpH);
  const fw = frame.w * raster.width;
  const fx0 = frame.x * raster.width + shiftX * fw;
  const cardBottomPx = (frame.y + frame.h) * raster.height;
  const fy0 = cardBottomPx - fullCardHPx + shiftY * fullCardHPx;

  const minY = Math.max(1, visTopPx + 2);
  const maxY = Math.min(raster.height - 1, visBottomPx - 2);
  const maxX = raster.width - 1;

  for (let y = 0; y < fpH; y++) {
    const ny = yStart + ((y + 0.5) / fpH) * (yEnd - yStart);
    const py = fy0 + ny * fullCardHPx;
    if (py < minY || py >= maxY) continue;
    for (let x = 0; x < fpW; x++) {
      const nx = (x + 0.5) / fpW;
      const px = fx0 + nx * fw;
      if (px < 1 || px >= maxX) continue;
      const idx = y * fpW + x;
      const [r, g, b] = sampleBilinearRGBA(raster, px, py);
      rgb[idx * 3] = r;
      rgb[idx * 3 + 1] = g;
      rgb[idx * 3 + 2] = b;
      visible[idx] = 1;
    }
  }
  return { rgb, visible };
}

function scorePatch(
  patch: ExtractedPatch,
  tpl: PortraitTemplate,
  pixelCount: number,
): { score: number; ncc: number; overlapFrac: number } {
  let n = 0;
  let sumA = 0;
  let sumB = 0;
  let absDiff = 0;

  for (let i = 0; i < pixelCount; i++) {
    if (!tpl.mask[i] || !patch.visible[i]) continue;
    const p = i * 3;
    const a0 = patch.rgb[p]!;
    const a1 = patch.rgb[p + 1]!;
    const a2 = patch.rgb[p + 2]!;
    const b0 = tpl.rgb[p]!;
    const b1 = tpl.rgb[p + 1]!;
    const b2 = tpl.rgb[p + 2]!;
    sumA += a0 + a1 + a2;
    sumB += b0 + b1 + b2;
    absDiff += Math.abs(a0 - b0) + Math.abs(a1 - b1) + Math.abs(a2 - b2);
    n += 3;
  }

  const overlapFrac = tpl.validCount > 0 ? n / 3 / tpl.validCount : 0;
  if (n < 45 || overlapFrac < 0.14) {
    return { score: -1, ncc: -1, overlapFrac };
  }

  const meanA = sumA / n;
  const meanB = sumB / n;
  let cov = 0;
  let varA = 0;
  let varB = 0;

  for (let i = 0; i < pixelCount; i++) {
    if (!tpl.mask[i] || !patch.visible[i]) continue;
    const p = i * 3;
    for (let c = 0; c < 3; c++) {
      const da = patch.rgb[p + c]! - meanA;
      const db = tpl.rgb[p + c]! - meanB;
      cov += da * db;
      varA += da * da;
      varB += db * db;
    }
  }

  const denom = Math.sqrt(varA * varB);
  const ncc = denom > 1e-6 ? cov / denom : 0;
  const l1Sim = 1 - absDiff / (n * 255);
  return { score: 0.6 * ncc + 0.4 * l1Sim, ncc, overlapFrac };
}

const FINE_SHIFTS: ReadonlyArray<[number, number]> = [
  [0, 0],
  [-0.03, 0],
  [0.03, 0],
  [0, -0.025],
  [0, 0.025],
  [-0.03, -0.025],
  [0.03, -0.025],
  [-0.03, 0.025],
  [0.03, 0.025],
  [0, -0.05],
  [0, 0.05],
];

export function matchCharacterPortrait(
  raster: RgbaRaster,
  frame: Rect,
  pack: PortraitPack,
): PortraitMatchResult {
  const pixelCount = pack.width * pack.height;
  const cardWPx = frame.w * raster.width;
  const heights = [cardWPx * PORTRAIT_ASPECT, frame.h * raster.height];
  const visTopPx = Math.max(frame.y * raster.height, VIEWPORT_TOP_NORM * raster.height);
  const visBottomPx = Math.min((frame.y + frame.h) * raster.height, raster.height);

  // Coarse scan across all 404 variants at (0, 0)
  const coarsePatches = heights.map((h) =>
    extractPatch(raster, frame, pack, h, visTopPx, visBottomPx, 0, 0),
  );

  const coarseScored = pack.templates.map((tpl) => {
    let best = scorePatch(coarsePatches[0]!, tpl, pixelCount);
    const alt = scorePatch(coarsePatches[1]!, tpl, pixelCount);
    if (alt.score > best.score) best = alt;
    return { tpl, ...best };
  });
  coarseScored.sort((a, b) => b.score - a.score);
  const shortlist = coarseScored.slice(0, 20);

  // Fine alignment across small shifts for top-20 shortlist
  const finePatches: ExtractedPatch[] = [];
  for (const h of heights) {
    for (const [sx, sy] of FINE_SHIFTS) {
      finePatches.push(extractPatch(raster, frame, pack, h, visTopPx, visBottomPx, sx, sy));
    }
  }

  const refined: PortraitCandidate[] = shortlist
    .map(({ tpl }) => {
      let best = { score: -1, ncc: -1, overlapFrac: 0 };
      for (const p of finePatches) {
        const s = scorePatch(p, tpl, pixelCount);
        if (s.score > best.score) best = s;
      }
      return {
        variantId: tpl.variantId,
        charId: tpl.charId,
        score: best.score,
        ncc: best.ncc,
        overlapFrac: best.overlapFrac,
      };
    })
    .filter((c) => c.score > 0.25)
    .sort((a, b) => b.score - a.score);

  const top = refined[0];
  const topCandidates = refined.slice(0, 5);
  if (!top || top.score < RELIABLE_SCORE) {
    return {
      charId: null,
      variantId: null,
      charConfidence: top?.score ?? 0,
      variantConfidence: top?.score ?? 0,
      charStatus: "low-confidence",
      variantStatus: "low-confidence",
      candidates: topCandidates,
    };
  }

  // Best runner-up from a DIFFERENT character determines character certainty
  const diffCharRunnerUp = refined.find((c) => c.charId !== top.charId);
  const charMargin = top.score - (diffCharRunnerUp?.score ?? 0);
  const charResolved = charMargin >= RELIABLE_MARGIN;

  // Best runner-up from ANY variant (including same character's other skins) determines skin certainty
  const secondVariant = refined[1];
  const skinMargin = top.score - (secondVariant?.score ?? 0);
  const variantResolved = charResolved && skinMargin >= SKIN_MARGIN;

  return {
    charId: charResolved ? top.charId : null,
    variantId: variantResolved ? top.variantId : null,
    charConfidence: top.score,
    variantConfidence: variantResolved ? top.score : 0,
    charStatus: charResolved ? "resolved" : "ambiguous",
    variantStatus: variantResolved ? "resolved" : charResolved ? "ambiguous" : "low-confidence",
    candidates: topCandidates,
  };
}
