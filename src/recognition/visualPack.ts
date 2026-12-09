/**
 * Visual fingerprint pack loader & raster helpers (works identically in Browser and Node).
 */

export interface RgbaRaster {
  width: number;
  height: number;
  data: Uint8Array | Uint8ClampedArray;
}

export interface PortraitTemplate {
  variantId: string;
  charId: string;
  validCount: number;
  rgb: Uint8Array;
  mask: Uint8Array;
}

export interface PortraitPack {
  width: number;
  height: number;
  yStart: number;
  yEnd: number;
  templates: PortraitTemplate[];
}

export interface PsychubeTemplate {
  id: string;
  validCount: number;
  gray: Float32Array;
  rg: Float32Array;
  bg: Float32Array;
  mask: Uint8Array;
}

export interface PsychubePack {
  width: number;
  height: number;
  templates: PsychubeTemplate[];
}

export interface InsightMaskTemplate {
  level: 1 | 2 | 3;
  width: number;
  height: number;
  vals: Float32Array;
  mean: number;
  norm: number;
  edges: Float32Array;
  edgeMean: number;
  edgeNorm: number;
}

export interface PortraitPackMeta {
  version: number;
  width: number;
  height: number;
  yStart: number;
  yEnd: number;
  entries: Array<{ variantId: string; charId: string; validCount: number }>;
}

export interface PsychubePackMeta {
  version: number;
  width: number;
  height: number;
  entries: Array<{ id: string; validCount: number }>;
}

export function unpackMask(bytes: Uint8Array, offset: number, pixelCount: number): Uint8Array {
  const mask = new Uint8Array(pixelCount);
  for (let i = 0; i < pixelCount; i++) {
    mask[i] = ((bytes[offset + (i >> 3)] ?? 0) >> (i & 7)) & 1;
  }
  return mask;
}

export function parsePortraitPack(meta: PortraitPackMeta, bin: Uint8Array): PortraitPack {
  const pixelCount = meta.width * meta.height;
  const rgbBytes = pixelCount * 3;
  const maskBytes = Math.ceil(pixelCount / 8);
  const recordSize = rgbBytes + maskBytes;

  const templates: PortraitTemplate[] = meta.entries.map((entry, idx) => {
    const start = idx * recordSize;
    const rgb = bin.subarray(start, start + rgbBytes);
    const mask = unpackMask(bin, start + rgbBytes, pixelCount);
    return {
      variantId: entry.variantId,
      charId: entry.charId,
      validCount: entry.validCount,
      rgb,
      mask,
    };
  });

  return {
    width: meta.width,
    height: meta.height,
    yStart: meta.yStart,
    yEnd: meta.yEnd,
    templates,
  };
}

export function parsePsychubePack(meta: PsychubePackMeta, bin: Uint8Array): PsychubePack {
  const pixelCount = meta.width * meta.height;
  const rgbBytes = pixelCount * 3;
  const maskBytes = Math.ceil(pixelCount / 8);
  const recordSize = rgbBytes + maskBytes;

  const templates: PsychubeTemplate[] = meta.entries.map((entry, idx) => {
    const start = idx * recordSize;
    const rgb = bin.subarray(start, start + rgbBytes);
    const mask = unpackMask(bin, start + rgbBytes, pixelCount);
    const gray = new Float32Array(pixelCount);
    const rg = new Float32Array(pixelCount);
    const bg = new Float32Array(pixelCount);
    for (let i = 0; i < pixelCount; i++) {
      const r = rgb[i * 3] ?? 0;
      const g = rgb[i * 3 + 1] ?? 0;
      const b = rgb[i * 3 + 2] ?? 0;
      gray[i] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      rg[i] = r - g;
      bg[i] = b - g;
    }
    return {
      id: entry.id,
      validCount: entry.validCount,
      gray,
      rg,
      bg,
      mask,
    };
  });

  return { width: meta.width, height: meta.height, templates };
}

export function computeSobelMagnitude(
  src: Float32Array,
  w: number,
  h: number,
): { mag: Float32Array; mean: number; norm: number } {
  const mag = new Float32Array(w * h);
  let sum = 0;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const gx =
        -src[(y - 1) * w + (x - 1)]! +
        src[(y - 1) * w + (x + 1)]! -
        2 * src[y * w + (x - 1)]! +
        2 * src[y * w + (x + 1)]! -
        src[(y + 1) * w + (x - 1)]! +
        src[(y + 1) * w + (x + 1)]!;
      const gy =
        -src[(y - 1) * w + (x - 1)]! -
        2 * src[(y - 1) * w + x]! -
        src[(y - 1) * w + (x + 1)]! +
        src[(y + 1) * w + (x - 1)]! +
        2 * src[(y + 1) * w + x]! +
        src[(y + 1) * w + (x + 1)]!;
      const m = Math.sqrt(gx * gx + gy * gy);
      mag[y * w + x] = m;
      sum += m;
    }
  }
  const mean = sum / (w * h);
  let sq = 0;
  for (let i = 0; i < w * h; i++) {
    const d = mag[i]! - mean;
    sq += d * d;
  }
  return { mag, mean, norm: Math.sqrt(sq) };
}

export function buildInsightMaskTemplate(
  level: 1 | 2 | 3,
  raster: RgbaRaster,
  targetW = 32,
  targetH = 27,
): InsightMaskTemplate {
  const vals = new Float32Array(targetW * targetH);
  let sum = 0;
  for (let y = 0; y < targetH; y++) {
    const sy = ((y + 0.5) / targetH) * raster.height;
    for (let x = 0; x < targetW; x++) {
      const sx = ((x + 0.5) / targetW) * raster.width;
      const [r, g, b] = sampleBilinearRGBA(raster, sx, sy);
      const v = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
      vals[y * targetW + x] = v;
      sum += v;
    }
  }
  const mean = sum / (targetW * targetH);
  let sq = 0;
  for (let i = 0; i < vals.length; i++) {
    const d = vals[i]! - mean;
    sq += d * d;
  }
  const sob = computeSobelMagnitude(vals, targetW, targetH);
  return {
    level,
    width: targetW,
    height: targetH,
    vals,
    mean,
    norm: Math.sqrt(sq),
    edges: sob.mag,
    edgeMean: sob.mean,
    edgeNorm: sob.norm,
  };
}

export function sampleBilinearRGBA(
  raster: RgbaRaster,
  fx: number,
  fy: number,
): [number, number, number] {
  const { width: imgW, height: imgH, data } = raster;
  const cx = Math.max(0, Math.min(imgW - 1, fx));
  const cy = Math.max(0, Math.min(imgH - 1, fy));
  const x0 = Math.floor(cx);
  const y0 = Math.floor(cy);
  const x1 = Math.min(imgW - 1, x0 + 1);
  const y1 = Math.min(imgH - 1, y0 + 1);
  const dx = cx - x0;
  const dy = cy - y0;
  const i00 = (y0 * imgW + x0) * 4;
  const i10 = (y0 * imgW + x1) * 4;
  const i01 = (y1 * imgW + x0) * 4;
  const i11 = (y1 * imgW + x1) * 4;
  const w00 = (1 - dx) * (1 - dy);
  const w10 = dx * (1 - dy);
  const w01 = (1 - dx) * dy;
  const w11 = dx * dy;
  return [
    (data[i00] ?? 0) * w00 + (data[i10] ?? 0) * w10 + (data[i01] ?? 0) * w01 + (data[i11] ?? 0) * w11,
    (data[i00 + 1] ?? 0) * w00 + (data[i10 + 1] ?? 0) * w10 + (data[i01 + 1] ?? 0) * w01 + (data[i11 + 1] ?? 0) * w11,
    (data[i00 + 2] ?? 0) * w00 + (data[i10 + 2] ?? 0) * w10 + (data[i01 + 2] ?? 0) * w01 + (data[i11 + 2] ?? 0) * w11,
  ];
}

export function downscaleRaster(raster: RgbaRaster, maxPixels: number): RgbaRaster {
  const total = raster.width * raster.height;
  if (total <= maxPixels) return raster;
  const scale = Math.sqrt(maxPixels / total);
  const outW = Math.max(1, Math.floor(raster.width * scale));
  const outH = Math.max(1, Math.floor(raster.height * scale));
  const out = new Uint8Array(outW * outH * 4);
  const { width: inW, height: inH, data } = raster;
  const xRatio = inW / outW;
  const yRatio = inH / outH;

  // Area (box-filter) averaging to avoid aliasing on 4K screenshots
  for (let y = 0; y < outH; y++) {
    const sy0 = Math.floor(y * yRatio);
    const sy1 = Math.min(inH, Math.max(sy0 + 1, Math.ceil((y + 1) * yRatio)));
    for (let x = 0; x < outW; x++) {
      const sx0 = Math.floor(x * xRatio);
      const sx1 = Math.min(inW, Math.max(sx0 + 1, Math.ceil((x + 1) * xRatio)));
      let r = 0, g = 0, b = 0, count = 0;
      for (let sy = sy0; sy < sy1; sy++) {
        let rowOff = (sy * inW + sx0) * 4;
        for (let sx = sx0; sx < sx1; sx++) {
          r += data[rowOff] ?? 0;
          g += data[rowOff + 1] ?? 0;
          b += data[rowOff + 2] ?? 0;
          rowOff += 4;
          count++;
        }
      }
      const idx = (y * outW + x) * 4;
      out[idx] = Math.round(r / count);
      out[idx + 1] = Math.round(g / count);
      out[idx + 2] = Math.round(b / count);
      out[idx + 3] = 255;
    }
  }
  return { width: outW, height: outH, data: out };
}

let cachedPortraitPack: Promise<PortraitPack> | null = null;
let cachedPsychubePack: Promise<PsychubePack> | null = null;
let cachedInsightMasks: Promise<InsightMaskTemplate[]> | null = null;

function assetUrl(relPath: string): string {
  const base = import.meta.env?.BASE_URL ?? "./";
  const prefix = base.endsWith("/") ? base : `${base}/`;
  return `${prefix}${relPath.replace(/^\/+/, "")}`;
}

export class RecognitionAssetError extends Error {
  readonly code = "ASSET_LOAD_FAILED";
  constructor(message: string) {
    super(message);
    this.name = "RecognitionAssetError";
  }
}

export function loadBrowserPortraitPack(): Promise<PortraitPack> {
  if (!cachedPortraitPack) {
    cachedPortraitPack = (async () => {
      const [metaRes, binRes] = await Promise.all([
        fetch(assetUrl("recognition/portraits.json")),
        fetch(assetUrl("recognition/portraits.bin")),
      ]);
      if (!metaRes.ok || !binRes.ok) {
        throw new RecognitionAssetError("Failed to load portraits pack");
      }
      const meta = (await metaRes.json()) as PortraitPackMeta;
      const bin = new Uint8Array(await binRes.arrayBuffer());
      return parsePortraitPack(meta, bin);
    })().catch((err) => {
      cachedPortraitPack = null;
      throw err;
    });
  }
  return cachedPortraitPack;
}

export function loadBrowserPsychubePack(): Promise<PsychubePack> {
  if (!cachedPsychubePack) {
    cachedPsychubePack = (async () => {
      const [metaRes, binRes] = await Promise.all([
        fetch(assetUrl("recognition/psychubes.json")),
        fetch(assetUrl("recognition/psychubes.bin")),
      ]);
      if (!metaRes.ok || !binRes.ok) {
        throw new RecognitionAssetError("Failed to load psychubes pack");
      }
      const meta = (await metaRes.json()) as PsychubePackMeta;
      const bin = new Uint8Array(await binRes.arrayBuffer());
      return parsePsychubePack(meta, bin);
    })().catch((err) => {
      cachedPsychubePack = null;
      throw err;
    });
  }
  return cachedPsychubePack;
}

async function fetchImageRaster(url: string): Promise<RgbaRaster> {
  const res = await fetch(url);
  if (!res.ok) throw new RecognitionAssetError(`Failed to load asset: ${url}`);
  const blob = await res.blob();
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("Canvas 2D context unavailable");
    ctx.drawImage(bitmap, 0, 0);
    const imgData = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
    return { width: bitmap.width, height: bitmap.height, data: imgData.data };
  } finally {
    bitmap.close();
  }
}

export function loadBrowserInsightMasks(): Promise<InsightMaskTemplate[]> {
  if (!cachedInsightMasks) {
    cachedInsightMasks = Promise.all(
      ([1, 2, 3] as const).map(async (level) => {
        const raster = await fetchImageRaster(assetUrl(`recognition/insight/insight-${level}.png`));
        return buildInsightMaskTemplate(level, raster);
      }),
    ).catch((err) => {
      cachedInsightMasks = null;
      throw err;
    });
  }
  return cachedInsightMasks;
}
