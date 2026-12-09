/**
 * Adaptive 6-column square-card psychube grid locator.
 * Uses 6-column luminance periodicity + bottom golden Lv-bar signal so it works
 * consistently across 16:9 PC, iPad, 21:9 mobile, and cropped psychube screenshots
 * (fixing the single-row / sidebar-shift limitations of the legacy gradient locator).
 */
import type { Rect } from "./contract";
import { locatePsychubes } from "./locatePsychubes";
import { downscaleRaster, type RgbaRaster } from "./visualPack";

function prefixSum(arr: Float32Array): Float32Array {
  const p = new Float32Array(arr.length + 1);
  for (let i = 0; i < arr.length; i++) p[i + 1] = p[i]! + arr[i]!;
  return p;
}

function rangeSum(prefix: Float32Array, a: number, b: number): number {
  const l = Math.max(0, Math.min(prefix.length - 1, Math.round(a)));
  const r = Math.max(l, Math.min(prefix.length - 1, Math.round(b)));
  return prefix[r]! - prefix[l]!;
}

/**
 * Locate all visible psychube cards via 6-column square-card lattice + golden bottom Lv-bar cue.
 */
export function locateSquarePsychubeLattice(raster: RgbaRaster): Rect[] {
  const work = downscaleRaster(raster, 480_000);
  const { width: w, height: h, data: d } = work;
  const pixelCount = w * h;
  const gray = new Uint8Array(pixelCount);
  const gold = new Float32Array(pixelCount);

  for (let i = 0, p = 0; i < pixelCount; i++, p += 4) {
    const r = d[p] ?? 0;
    const g = d[p + 1] ?? 0;
    const b = d[p + 2] ?? 0;
    const yVal = Math.round((r * 299 + g * 587 + b * 114) / 1000);
    gray[i] = yVal;
    // Warm golden glow on bottom Lv bar of complete psychube cards (R > G > B)
    const warm = Math.max(0, Math.min(r - b, g - b * 0.85)) / 255;
    gold[i] = warm * (yVal / 255);
  }

  const hist = new Uint32Array(256);
  for (let i = 0; i < pixelCount; i++) hist[gray[i]!]! += 1;
  const quantile = (frac: number): number => {
    const target = Math.floor((pixelCount - 1) * frac);
    let acc = 0;
    for (let v = 0; v < 256; v++) {
      acc += hist[v]!;
      if (acc > target) return v;
    }
    return 255;
  };

  const bg = quantile(0.18);
  const fg = quantile(0.85);
  const contrast = Math.max(12, fg - bg);

  // Column foreground profile (skip top 12% header bar)
  const yStart = Math.floor(h * 0.12);
  const colProf = new Float32Array(w);
  for (let x = 0; x < w; x++) {
    let s = 0;
    for (let y = yStart; y < h; y++) {
      s += Math.max(0, Math.min(1, (gray[y * w + x]! - bg) / contrast));
    }
    colProf[x] = s / Math.max(1, h - yStart);
  }
  const colP = prefixSum(colProf);

  const minCardW = Math.max(16, Math.round(w * 0.065));
  const maxCardW = Math.min(Math.round(w * 0.155), Math.floor(w / 6.2));
  const step = Math.max(1, Math.round(w * 0.002));

  let bestCol: { left: number; cardW: number; pitch: number; score: number } | null = null;
  for (const ratio of [0.7, 0.717, 0.735, 0.76]) {
    for (let cardW = minCardW; cardW <= maxCardW; cardW += step) {
      const pitch = cardW / ratio;
      const span = 5 * pitch + cardW;
      if (span > w * 0.96) continue;
      for (let left = Math.floor(w * 0.02); left + span <= w * 0.99; left += step) {
        let cSum = 0;
        let gSum = 0;
        let gLen = 0;
        let minColMean = 1;
        for (let c = 0; c < 6; c++) {
          const x0 = left + c * pitch;
          const cm = rangeSum(colP, x0, x0 + cardW) / cardW;
          cSum += cm;
          if (cm < minColMean) minColMean = cm;
          if (c < 5) {
            const gx0 = x0 + cardW;
            const gx1 = left + (c + 1) * pitch;
            gSum += rangeSum(colP, gx0, gx1);
            gLen += gx1 - gx0;
          }
        }
        const cardMean = cSum / 6;
        const gapMean = gSum / Math.max(1, gLen);
        // Reject shifting onto the empty dark left sidebar
        if (minColMean < cardMean * 0.55) continue;

        let edgeScore = 0;
        for (let c = 0; c < 6; c++) {
          const lx = Math.max(1, Math.min(w - 2, Math.round(left + c * pitch)));
          const rx = Math.max(1, Math.min(w - 2, Math.round(left + c * pitch + cardW)));
          edgeScore +=
            Math.max(0, colProf[lx + 1]! - colProf[lx - 1]!) +
            Math.max(0, colProf[rx - 1]! - colProf[rx + 1]!);
        }
        const score = cardMean - gapMean + 0.35 * (edgeScore / 12);
        if (!bestCol || score > bestCol.score) {
          bestCol = { left, cardW, pitch, score };
        }
      }
    }
  }

  if (!bestCol || bestCol.score < 0.14) return [];

  // Row luminance & golden bottom-bar profiles strictly inside the 6 columns
  const rowProf = new Float32Array(h);
  const goldProf = new Float32Array(h);
  for (let y = 0; y < h; y++) {
    let s = 0;
    let gs = 0;
    let cnt = 0;
    for (let c = 0; c < 6; c++) {
      const x0 = Math.max(0, Math.round(bestCol.left + c * bestCol.pitch + bestCol.cardW * 0.08));
      const x1 = Math.min(w, Math.round(bestCol.left + c * bestCol.pitch + bestCol.cardW * 0.92));
      for (let x = x0; x < x1; x++) {
        s += Math.max(0, Math.min(1, (gray[y * w + x]! - bg) / contrast));
        gs += gold[y * w + x]!;
        cnt++;
      }
    }
    rowProf[y] = cnt > 0 ? s / cnt : 0;
    goldProf[y] = cnt > 0 ? gs / cnt : 0;
  }

  const rowP = prefixSum(rowProf);
  const goldP = prefixSum(goldProf);
  const cardH = bestCol.cardW / 0.971;

  let bestRow: { top: number; pitch: number; rows: number; score: number } | null = null;
  for (const pitchMult of [1.18, 1.2, 1.22, 1.24, 1.26]) {
    const rowPitch = cardH * pitchMult;
    const yStep = Math.max(1, Math.round(cardH * 0.015));
    for (let top = Math.floor(h * 0.1); top + cardH * 2 <= h; top += yStep) {
      let rows = 0;
      while (top + rows * rowPitch + cardH <= h * 0.995) rows++;
      if (rows < 2 || rows > 5) continue;

      let cSum = 0;
      let gSum = 0;
      let gLen = 0;
      let botGold = 0;
      let topEdge = 0;
      for (let r = 0; r < rows; r++) {
        const y0 = top + r * rowPitch;
        const y1 = y0 + cardH;
        cSum += rangeSum(rowP, y0, y1) / cardH;
        botGold += rangeSum(goldP, y0 + cardH * 0.82, y1) / (cardH * 0.18);
        const ty = Math.max(1, Math.min(h - 2, Math.round(y0)));
        const by = Math.max(1, Math.min(h - 2, Math.round(y1)));
        topEdge +=
          Math.max(0, rowProf[ty + 1]! - rowProf[ty - 1]!) +
          Math.max(0, rowProf[by - 1]! - rowProf[by + 1]!);
        if (r < rows - 1) {
          const gy0 = y1;
          const gy1 = top + (r + 1) * rowPitch;
          gSum += rangeSum(rowP, gy0, gy1);
          gLen += gy1 - gy0;
        }
      }

      const cardMean = cSum / rows;
      const gapMean = gSum / Math.max(1, gLen);
      const meanGold = botGold / rows;
      const score = cardMean - gapMean + 1.2 * meanGold + 0.35 * (topEdge / (rows * 2)) + 0.04 * rows;
      if (!bestRow || score > bestRow.score) {
        bestRow = { top, pitch: rowPitch, rows, score };
      }
    }
  }

  if (!bestRow || bestRow.score < 0.16) return [];

  const frames: Rect[] = [];
  for (let r = 0; r < bestRow.rows; r++) {
    const ry = bestRow.top + r * bestRow.pitch;
    for (let c = 0; c < 6; c++) {
      const cx = bestCol.left + c * bestCol.pitch;
      frames.push({
        x: cx / w,
        y: ry / h,
        w: bestCol.cardW / w,
        h: cardH / h,
      });
    }
  }
  return frames;
}

export function locatePsychubesAdaptive(raster: RgbaRaster): Rect[] {
  // Primary: adaptive 6-column square-card lattice with golden Lv-bar row cue
  const lattice = locateSquarePsychubeLattice(raster);
  if (lattice.length >= 12) return lattice;

  // Fallback: legacy gradient locator (e.g. single-row cropped psychube strip)
  const direct = locatePsychubes({
    width: raster.width,
    height: raster.height,
    data: raster.data,
    channels: 4,
  })
    .filter((c) => c.complete)
    .map((c) => c.frame);
  if (direct.length > lattice.length) return direct;
  return lattice;
}
