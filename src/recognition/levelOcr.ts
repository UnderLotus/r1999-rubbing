/**
 * Lightweight single-model ONNX digit/level recognizer (`en_PP-OCRv4_rec_mobile.onnx`).
 * Runs ONLY on cropped card Level strips and Psychube Amplification corners —
 * no text detector, no Tesseract, no language packs.
 */
import type { Field, Rect } from "./contract";
import { RecognitionAssetError, sampleBilinearRGBA, type RgbaRaster } from "./visualPack";

export interface LevelOcrSession {
  runTextCrop(
    raster: RgbaRaster,
    rx: number,
    ry: number,
    rw: number,
    rh: number,
  ): Promise<{ raw: string; confidence: number }>;
  dispose(): Promise<void>;
}

const TARGET_HEIGHT = 48;
const MAX_WIDTH = 320;

export function parseLevelFromRaw(raw: string): number | null {
  const parseDigits = (s: string): number | null => {
    const clean = s.replace(/[Oo]/g, "0").replace(/[lI|]/g, "1");
    if (!/^\d{1,2}$/.test(clean)) return null;
    const v = parseInt(clean, 10);
    return v >= 1 && v <= 60 ? v : null;
  };
  // Priority 1: explicit marker ("Lv.", "v.", "w.", ".") followed by 1–2 digits
  const markerMatch = raw.match(/(?:[LlVvWw]\s*[vV]?\.?|\.)\s*([0-9OoIlI|]{1,2})/);
  if (markerMatch?.[1]) {
    const v = parseDigits(markerMatch[1]);
    if (v !== null) return v;
  }
  // Priority 2: any 2-digit sequence (reject out-of-range numbers like "99" instead of grabbing "9")
  const twoDigit = raw.match(/([0-9Oo]{2})/);
  if (twoDigit?.[1]) {
    return parseDigits(twoDigit[1]);
  }
  // Priority 3: single digit
  const oneDigit = raw.match(/([0-9])/);
  if (oneDigit?.[1]) {
    return parseDigits(oneDigit[1]);
  }
  return null;
}

export function parseAmplificationFromRaw(raw: string): (1 | 2 | 3 | 4 | 5) | null {
  const clean = raw.trim().replace(/[lI|]/g, "1").replace(/[Ss]/g, "5");
  const m = clean.match(/[1-5]/);
  if (!m) return null;
  const v = parseInt(m[0], 10);
  return v >= 1 && v <= 5 ? (v as 1 | 2 | 3 | 4 | 5) : null;
}

export async function createLevelOcrSession(
  modelBytes: Uint8Array,
  dictText: string,
  wasmPaths?: string,
): Promise<LevelOcrSession> {
  const ort = await import("onnxruntime-web/wasm");
  const lines = dictText.split(/\r?\n/).filter((l) => l.length > 0);
  const vocab = ["", ...lines, " "];

  ort.env.wasm.numThreads = 1;
  if (wasmPaths) {
    ort.env.wasm.wasmPaths = wasmPaths;
  }

  const session = await ort.InferenceSession.create(modelBytes, {
    executionProviders: ["wasm"],
  });

  async function runTextCrop(
    raster: RgbaRaster,
    rx: number,
    ry: number,
    rw: number,
    rh: number,
  ): Promise<{ raw: string; confidence: number }> {
    const x0 = Math.max(0, Math.floor(rx));
    const y0 = Math.max(0, Math.floor(ry));
    const w = Math.max(8, Math.min(raster.width - x0, Math.ceil(rw)));
    const h = Math.max(8, Math.min(raster.height - y0, Math.ceil(rh)));

    const targetW = Math.min(MAX_WIDTH, Math.max(48, Math.round((w / h) * TARGET_HEIGHT)));
    const tensorData = new Float32Array(3 * TARGET_HEIGHT * targetW);
    const planeSize = TARGET_HEIGHT * targetW;

    for (let y = 0; y < TARGET_HEIGHT; y++) {
      const sy = y0 + ((y + 0.5) / TARGET_HEIGHT) * h;
      for (let x = 0; x < targetW; x++) {
        const sx = x0 + ((x + 0.5) / targetW) * w;
        const [r, g, b] = sampleBilinearRGBA(raster, sx, sy);
        const idx = y * targetW + x;
        tensorData[idx] = b / 127.5 - 1;
        tensorData[planeSize + idx] = g / 127.5 - 1;
        tensorData[2 * planeSize + idx] = r / 127.5 - 1;
      }
    }

    const input = new ort.Tensor("float32", tensorData, [1, 3, TARGET_HEIGHT, targetW]);
    const outputMap = await session.run({ x: input });
    const out = Object.values(outputMap)[0]!;
    const outData = out.data as Float32Array;
    const [, timeSteps, classes] = out.dims as [number, number, number];

    let prev = 0;
    let raw = "";
    let confSum = 0;
    let confCount = 0;

    for (let t = 0; t < timeSteps; t++) {
      const base = t * classes;
      let bestIdx = 0;
      let bestVal = outData[base]!;
      for (let c = 1; c < classes; c++) {
        const val = outData[base + c]!;
        if (val > bestVal) {
          bestVal = val;
          bestIdx = c;
        }
      }
      if (bestIdx !== 0 && bestIdx !== prev) {
        raw += vocab[bestIdx] ?? "";
        confSum += bestVal;
        confCount++;
      }
      prev = bestIdx;
    }

    return {
      raw,
      confidence: confCount > 0 ? confSum / confCount : 0,
    };
  }

  return {
    runTextCrop,
    async dispose() {
      await session.release();
    },
  };
}

let cachedBrowserSession: Promise<LevelOcrSession> | null = null;

function assetUrl(relPath: string): string {
  const base = import.meta.env?.BASE_URL ?? "./";
  const prefix = base.endsWith("/") ? base : `${base}/`;
  return `${prefix}${relPath.replace(/^\/+/, "")}`;
}

export function loadBrowserLevelOcrSession(): Promise<LevelOcrSession> {
  if (!cachedBrowserSession) {
    cachedBrowserSession = (async () => {
      const wasmRel = assetUrl("recognition/level-ocr/");
      const wasmBase =
        typeof document !== "undefined" ? new URL(wasmRel, document.baseURI).href : wasmRel;
      const [modelRes, dictRes] = await Promise.all([
        fetch(assetUrl("recognition/level-ocr/en_PP-OCRv4_rec_mobile.onnx")),
        fetch(assetUrl("recognition/level-ocr/en_dict.txt")),
      ]);
      if (!modelRes.ok || !dictRes.ok) {
        throw new RecognitionAssetError("Failed to load level-ocr model");
      }
      const [modelBuf, dictText] = await Promise.all([
        modelRes.arrayBuffer(),
        dictRes.text(),
      ]);
      return createLevelOcrSession(new Uint8Array(modelBuf), dictText, wasmBase);
    })().catch((err) => {
      cachedBrowserSession = null;
      throw err;
    });
  }
  return cachedBrowserSession;
}

export async function recognizeCardLevel(
  raster: RgbaRaster,
  frame: Rect,
  ocr: LevelOcrSession,
): Promise<{ field: Field<number>; raw: string; yShiftWu: number }> {
  const cardW = frame.w * raster.width;
  const cardX = frame.x * raster.width;
  const cardBottom = (frame.y + frame.h) * raster.height;

  // Primary nominal strip + two vertical shift fallbacks (handles bottom-edge extrapolation drift)
  const attempts: ReadonlyArray<{ x: number; w: number; yTopWu: number; hWu: number; yShiftWu: number }> = [
    { x: 0.22, w: 0.56, yTopWu: 0.465, hWu: 0.17, yShiftWu: 0 },
    { x: 0.22, w: 0.56, yTopWu: 0.545, hWu: 0.17, yShiftWu: 0.08 },
    { x: 0.22, w: 0.56, yTopWu: 0.395, hWu: 0.17, yShiftWu: -0.07 },
  ];

  let bestLevel: number | null = null;
  let bestConf = 0;
  let bestRaw = "";
  let bestShift = 0;

  for (const att of attempts) {
    const res = await ocr.runTextCrop(
      raster,
      cardX + att.x * cardW,
      cardBottom - att.yTopWu * cardW,
      att.w * cardW,
      att.hWu * cardW,
    );
    const parsed = parseLevelFromRaw(res.raw);
    if (parsed !== null && (bestLevel === null || res.confidence > bestConf)) {
      bestLevel = parsed;
      bestConf = res.confidence;
      bestRaw = res.raw;
      bestShift = att.yShiftWu;
    }
    // Stop immediately on a clean high-confidence match
    if (bestLevel !== null && bestConf >= 0.62) break;
  }

  if (bestLevel === null) {
    return {
      field: { unresolved: true, reason: "low-confidence", candidates: [], sources: [] },
      raw: bestRaw,
      yShiftWu: 0,
    };
  }
  if (bestConf < 0.30) {
    return {
      field: {
        unresolved: true,
        reason: "low-confidence",
        candidates: [{ value: bestLevel, confidence: bestConf }],
        sources: [],
      },
      raw: bestRaw,
      yShiftWu: bestShift,
    };
  }
  return { field: { value: bestLevel, confidence: bestConf }, raw: bestRaw, yShiftWu: bestShift };
}

export async function recognizePsychubeAmplification(
  raster: RgbaRaster,
  frame: Rect,
  ocr: LevelOcrSession,
): Promise<{ field: Field<1 | 2 | 3 | 4 | 5>; raw: string }> {
  const fx0 = frame.x * raster.width;
  const fw = frame.w * raster.width;
  const fy0 = frame.y * raster.height;

  const res = await ocr.runTextCrop(
    raster,
    fx0 + 0.02 * fw,
    fy0 + 0.06 * fw,
    0.18 * fw,
    0.25 * fw,
  );
  const amp = parseAmplificationFromRaw(res.raw);
  if (amp === null) {
    return {
      field: { unresolved: true, reason: "low-confidence", candidates: [], sources: [] },
      raw: res.raw,
    };
  }
  return { field: { value: amp, confidence: res.confidence }, raw: res.raw };
}
