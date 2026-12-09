/**
 * End-to-end Card-First Visual Recognition Batch Pipeline.
 * Supports mixed batches of Character Box screenshots (any language: CN/TW/EN/JP/KR)
 * and Psychube Inventory screenshots, all running 100% locally in the browser.
 */
import { recognitionCharacters } from "../data/recognition-catalog";
import type { Field, Rect } from "./contract";
import { decodeImage } from "./decodeImage";
import { detectCards } from "./detectCards";
import { recognizeCardInsight, type InsightValue } from "./insightMatcher";
import {
  loadBrowserLevelOcrSession,
  recognizeCardLevel,
  recognizePsychubeAmplification,
  type LevelOcrSession,
} from "./levelOcr";
import { matchCharacterPortrait, type PortraitCandidate } from "./matchPortrait";
import { recognizeCardPortray, type PortrayValue } from "./portrayMatcher";
import { locatePsychubesAdaptive } from "./psychubeLocator";
import { matchPsychubeCard } from "./psychubeMatcher";
import {
  downscaleRaster,
  loadBrowserInsightMasks,
  loadBrowserPortraitPack,
  loadBrowserPsychubePack,
  type InsightMaskTemplate,
  type PortraitPack,
  type PsychubePack,
  type RgbaRaster,
} from "./visualPack";

export type PageKind = "characters" | "psychubes" | "unknown";

const LEVEL_CAPS: Record<InsightValue, number> = { 0: 30, 1: 40, 2: 50, 3: 60 };
const charById = new Map(recognitionCharacters.map((c) => [c.id, c]));

export interface RecognizedCharacterItem {
  /** Official 4-digit Base ID. */
  id: string;
  insight: InsightValue;
  level: number;
  portray: PortrayValue;
  /** Selected variant ID (6-digit or canonical), or null to use defaultVariant. */
  variant: string | null;
  /** True if any field had low confidence, conflict, or ambiguity and deserves a quick check. */
  needsReview: boolean;
  reviewReasons: string[];
  /** Best confidence scores per field (0..1). */
  confidence: {
    character: number;
    variant: number;
    insight: number;
    level: number;
    portray: number;
  };
  /** Top portrait candidates for quick switching in Review UI. */
  portraitCandidates: PortraitCandidate[];
  /** Cropped card image data URL from the user's screenshot (for visual verification). */
  evidenceCropUrl: string | null;
  sourceFiles: string[];
}

export interface PendingCharacterCard {
  tempId: string;
  sourceFile: string;
  evidenceCropUrl: string | null;
  candidates: PortraitCandidate[];
  insight: InsightValue;
  level: number;
  portray: PortrayValue;
  rawLevelText: string;
}

export interface RecognizedPsychubeItem {
  psychubeId: string;
  amplification: 1 | 2 | 3 | 4 | 5;
  needsReview: boolean;
  reviewReasons: string[];
  confidence: {
    psychube: number;
    amplification: number;
  };
  candidates: Array<{ value: string; confidence: number }>;
  evidenceCropUrl: string | null;
  sourceFiles: string[];
}

export interface PendingPsychubeCard {
  tempId: string;
  sourceFile: string;
  evidenceCropUrl: string | null;
  candidates: Array<{ value: string; confidence: number }>;
  amplification: 1 | 2 | 3 | 4 | 5;
}

export interface FileError {
  fileName: string;
  message: string;
}

export interface BatchRecognitionResult {
  characters: RecognizedCharacterItem[];
  pendingCharacters: PendingCharacterCard[];
  psychubes: RecognizedPsychubeItem[];
  pendingPsychubes: PendingPsychubeCard[];
  fileSummaries: Array<{
    fileName: string;
    pageKind: PageKind;
    detectedCards: number;
    elapsedMs: number;
  }>;
  errors: FileError[];
  totalElapsedMs: number;
}

export interface RecognitionProgress {
  stage: "loading-assets" | "processing";
  current: number;
  total: number;
  fileName?: string;
  recognizedCharacters: number;
  recognizedPsychubes: number;
}

export interface RecognitionResources {
  portraits: PortraitPack;
  psychubes: PsychubePack;
  insightMasks: InsightMaskTemplate[];
  levelOcr: LevelOcrSession;
}

export interface RasterInput {
  fileName: string;
  raster: RgbaRaster;
  evidenceCropper?: (frame: Rect) => string | null;
}

function isResolved<T>(field: Field<T>): field is { value: T; confidence: number } {
  return "value" in field;
}

const MAX_NORMAL_CARD_ASPECT = 2.48;
const TARGET_CARD_ASPECT = 2.34;

/**
 * Reject blank/uniform trailing grid slots (e.g. empty dark background columns on the last row).
 * Real character/psychube cards always have substantial luminance contrast (even sparse cards like Door).
 */
export function isOccupiedCardFrame(raster: RgbaRaster, frame: Rect): boolean {
  const x0 = Math.max(0, Math.floor((frame.x + frame.w * 0.08) * raster.width));
  const x1 = Math.min(raster.width, Math.ceil((frame.x + frame.w * 0.92) * raster.width));
  const y0 = Math.max(0, Math.floor((frame.y + frame.h * 0.08) * raster.height));
  const y1 = Math.min(raster.height, Math.ceil((frame.y + frame.h * 0.88) * raster.height));
  if (x1 - x0 < 8 || y1 - y0 < 8) return false;

  const stepX = Math.max(1, Math.floor((x1 - x0) / 18));
  const stepY = Math.max(1, Math.floor((y1 - y0) / 24));
  const lums: number[] = [];
  for (let y = y0; y < y1; y += stepY) {
    const rowOff = y * raster.width;
    for (let x = x0; x < x1; x += stepX) {
      const p = (rowOff + x) * 4;
      lums.push(
        0.299 * raster.data[p]! +
          0.587 * raster.data[p + 1]! +
          0.114 * raster.data[p + 2]!,
      );
    }
  }
  if (lums.length < 16) return false;

  let sum = 0;
  for (let i = 0; i < lums.length; i++) sum += lums[i]!;
  const mean = sum / lums.length;
  let sq = 0;
  for (let i = 0; i < lums.length; i++) {
    const d = lums[i]! - mean;
    sq += d * d;
  }
  const std = Math.sqrt(sq / lums.length);
  if (std < 12) return false;

  lums.sort((a, b) => a - b);
  const p10 = lums[Math.floor(lums.length * 0.1)]!;
  const p95 = lums[Math.floor(lums.length * 0.95)]!;
  return p95 - p10 >= 25;
}

/**
 * Filter out phantom header-bar rows, normalize aspect overshoot on sparse rows,
 * drop overlapping phantom rows, and reject blank trailing slots.
 */
function sanitizeCharacterFrames(frames: readonly Rect[], raster: RgbaRaster): Rect[] {
  // Normalize physical card aspect when sparse-row pitch overestimates height
  const normalized = frames.map((f) => {
    const wPx = f.w * raster.width;
    const hPx = f.h * raster.height;
    if (wPx > 0 && hPx / wPx > MAX_NORMAL_CARD_ASPECT) {
      const targetH = (wPx * TARGET_CARD_ASPECT) / raster.height;
      if (f.y >= 0.08) {
        return { ...f, h: targetH };
      }
      return { ...f, y: f.y + f.h - targetH, h: targetH };
    }
    return f;
  });

  // Keep only bottom-visible frames that reach meaningfully into the card viewport (y + h >= 0.30)
  const valid = normalized.filter(
    (f) => f.y + f.h <= 1.018 && f.y + f.h >= 0.30 && isOccupiedCardFrame(raster, f),
  );
  if (valid.length === 0) return [];

  // Group frames into rows by vertical center
  const rows: Array<{ yMin: number; yMax: number; frames: Rect[] }> = [];
  for (const f of [...valid].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const cy = f.y + f.h / 2;
    const match = rows.find((r) => Math.abs((r.yMin + r.yMax) / 2 - cy) < f.h * 0.35);
    if (match) {
      match.frames.push(f);
      match.yMin = Math.min(match.yMin, f.y);
      match.yMax = Math.max(match.yMax, f.y + f.h);
    } else {
      rows.push({ yMin: f.y, yMax: f.y + f.h, frames: [f] });
    }
  }

  // Drop phantom rows that overlap vertically (>25% of row height) with a lower, better-centered row
  const keptRows: typeof rows = [];
  for (let i = 0; i < rows.length; i++) {
    const curr = rows[i]!;
    const next = rows[i + 1];
    if (next) {
      const overlap = Math.min(curr.yMax, next.yMax) - Math.max(curr.yMin, next.yMin);
      const minH = Math.min(curr.yMax - curr.yMin, next.yMax - next.yMin);
      if (overlap > minH * 0.25) {
        // Keep whichever row is NOT stuck inside the top header bar (y < 0.08)
        if (curr.yMin < 0.08 && next.yMin >= 0.08) {
          continue;
        }
      }
    }
    keptRows.push(curr);
  }

  return keptRows.flatMap((r) => r.frames);
}

function sampleVisualFit(
  raster: RgbaRaster,
  charFrames: readonly Rect[],
  psyFrames: readonly Rect[],
  resources?: Pick<RecognitionResources, "portraits" | "psychubes">,
): "characters" | "psychubes" {
  if (!resources) {
    return psyFrames.length >= 6 && (charFrames.length === 0 || psyFrames.length > charFrames.length)
      ? "psychubes"
      : "characters";
  }

  // Prioritize fully visible (non-top-clipped) frames so scrolled partial rows don't skew page classification
  const prioritizedChars = [...charFrames].sort((a, b) => {
    const aComplete = a.y >= 0.06 && a.y + a.h <= 1.01 ? 1 : 0;
    const bComplete = b.y >= 0.06 && b.y + b.h <= 1.01 ? 1 : 0;
    if (aComplete !== bComplete) return bComplete - aComplete;
    return b.y - a.y;
  });
  const charSample = prioritizedChars.slice(0, 12);
  let charHits = 0;
  let charScoreSum = 0;
  for (const f of charSample) {
    const m = matchCharacterPortrait(raster, f, resources.portraits);
    if (m.charId) charHits++;
    charScoreSum += m.charConfidence;
  }
  const charAvg = charSample.length > 0 ? charScoreSum / charSample.length : 0;

  const psySample = psyFrames.filter((f) => isOccupiedCardFrame(raster, f)).slice(0, 12);
  let psyHits = 0;
  let psyScoreSum = 0;
  for (const f of psySample) {
    const m = matchPsychubeCard(raster, f, resources.psychubes);
    if (isResolved(m)) {
      psyHits++;
      psyScoreSum += m.confidence;
    } else {
      psyScoreSum += m.candidates[0]?.confidence ?? 0;
    }
  }
  const psyAvg = psySample.length > 0 ? psyScoreSum / psySample.length : 0;

  const charHitRate = charSample.length > 0 ? charHits / charSample.length : 0;
  const psyHitRate = psySample.length > 0 ? psyHits / psySample.length : 0;
  if (charHitRate > psyHitRate) return "characters";
  if (psyHitRate > charHitRate) return "psychubes";
  return psyAvg > charAvg ? "psychubes" : "characters";
}

export function classifyScreenshot(
  raster: RgbaRaster,
  resources?: Pick<RecognitionResources, "portraits" | "psychubes">,
): {
  pageKind: PageKind;
  charFrames: Rect[];
  psychubeFrames: Rect[];
} {
  const workRaster = downscaleRaster(raster, 590_000);
  const psyFrames = locatePsychubesAdaptive(raster);

  const charDet = detectCards({
    width: workRaster.width,
    height: workRaster.height,
    data: workRaster.data,
    channels: 4,
  });
  const rawCharFrames = charDet.status === "ok" ? charDet.frames.map((f) => f.frame) : [];
  const charFrames = sanitizeCharacterFrames(rawCharFrames, raster);
  const occupiedPsyFrames = psyFrames.filter((f) => isOccupiedCardFrame(raster, f));

  if (charFrames.length > 0 && occupiedPsyFrames.length >= 6) {
    const winner = sampleVisualFit(raster, charFrames, occupiedPsyFrames, resources);
    return winner === "psychubes"
      ? { pageKind: "psychubes", charFrames: [], psychubeFrames: occupiedPsyFrames }
      : { pageKind: "characters", charFrames, psychubeFrames: [] };
  }
  if (occupiedPsyFrames.length >= 6) {
    return { pageKind: "psychubes", charFrames: [], psychubeFrames: occupiedPsyFrames };
  }
  if (charFrames.length > 0) {
    return { pageKind: "characters", charFrames, psychubeFrames: [] };
  }
  if (occupiedPsyFrames.length > 0) {
    return { pageKind: "psychubes", charFrames: [], psychubeFrames: occupiedPsyFrames };
  }
  return { pageKind: "unknown", charFrames: [], psychubeFrames: [] };
}

let nextPendingSeq = 0;

function createBrowserCropper(source: ImageBitmap | HTMLCanvasElement): (frame: Rect) => string | null {
  return (frame: Rect) => {
    try {
      const w = source.width;
      const h = source.height;
      const sx = Math.max(0, Math.floor(frame.x * w));
      const sy = Math.max(0, Math.floor(frame.y * h));
      const x1 = Math.min(w, Math.ceil((frame.x + frame.w) * w));
      const y1 = Math.min(h, Math.ceil((frame.y + frame.h) * h));
      const sw = Math.max(1, x1 - sx);
      const sh = Math.max(1, y1 - sy);
      const maxDim = 200;
      const scale = Math.min(1, maxDim / Math.max(sw, sh));
      const outW = Math.max(1, Math.round(sw * scale));
      const outH = Math.max(1, Math.round(sh * scale));
      const canvas = document.createElement("canvas");
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;
      ctx.drawImage(source, sx, sy, sw, sh, 0, 0, outW, outH);
      return canvas.toDataURL("image/jpeg", 0.82);
    } catch {
      return null;
    }
  };
}

function bitmapToRaster(bitmap: ImageBitmap): RgbaRaster {
  const canvas = document.createElement("canvas");
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new Error("Canvas 2D context unavailable");
  ctx.drawImage(bitmap, 0, 0);
  const imgData = ctx.getImageData(0, 0, bitmap.width, bitmap.height);
  return { width: bitmap.width, height: bitmap.height, data: imgData.data };
}

export function mergeRecognizedCharacter(
  existing: RecognizedCharacterItem,
  incoming: RecognizedCharacterItem,
): RecognizedCharacterItem {
  const mergedSources = [...existing.sourceFiles];
  for (const file of incoming.sourceFiles) {
    if (!mergedSources.includes(file)) mergedSources.push(file);
  }
  const confidence = { ...existing.confidence };
  let level = existing.level;
  let insight = existing.insight;
  let portray = existing.portray;
  let variant = existing.variant;
  let evidenceCropUrl = existing.evidenceCropUrl;
  let portraitCandidates = existing.portraitCandidates;

  if (incoming.confidence.level > confidence.level) {
    level = incoming.level;
    confidence.level = incoming.confidence.level;
  }
  if (incoming.confidence.insight > confidence.insight) {
    insight = incoming.insight;
    confidence.insight = incoming.confidence.insight;
  }
  if (incoming.confidence.portray > confidence.portray) {
    portray = incoming.portray;
    confidence.portray = incoming.confidence.portray;
  }
  if (incoming.confidence.variant > confidence.variant) {
    variant = incoming.variant;
    confidence.variant = incoming.confidence.variant;
  }
  if (incoming.confidence.character > confidence.character && incoming.evidenceCropUrl) {
    evidenceCropUrl = incoming.evidenceCropUrl;
    confidence.character = incoming.confidence.character;
    portraitCandidates = incoming.portraitCandidates;
  }

  const charDef = charById.get(existing.id);
  const maxInsight = charDef?.maxInsight ?? 3;
  const clampedInsight = Math.min(maxInsight, insight) as InsightValue;
  const cap = LEVEL_CAPS[clampedInsight];
  const mergedReasons: string[] = [];
  if (confidence.variant <= 0) mergedReasons.push("variant");
  if (confidence.level < 0.35) mergedReasons.push("level");
  if (confidence.insight < 0.44) mergedReasons.push("insight");
  if (confidence.portray < 0.5) mergedReasons.push("portray");
  if (level > cap) mergedReasons.push("level-cap");

  return {
    id: existing.id,
    insight: clampedInsight,
    level: Math.min(cap, Math.max(1, level)),
    portray,
    variant,
    needsReview: mergedReasons.length > 0,
    reviewReasons: mergedReasons,
    confidence,
    portraitCandidates,
    evidenceCropUrl,
    sourceFiles: mergedSources,
  };
}

export function mergeRecognizedPsychube(
  existing: RecognizedPsychubeItem,
  incoming: RecognizedPsychubeItem,
): RecognizedPsychubeItem {
  const mergedSources = [...existing.sourceFiles];
  for (const file of incoming.sourceFiles) {
    if (!mergedSources.includes(file)) mergedSources.push(file);
  }
  const confidence = { ...existing.confidence };
  let amplification = existing.amplification;
  let evidenceCropUrl = existing.evidenceCropUrl;
  let candidates = existing.candidates;

  if (
    incoming.amplification > amplification ||
    (incoming.amplification === amplification &&
      incoming.confidence.amplification > confidence.amplification)
  ) {
    amplification = incoming.amplification;
    confidence.amplification = incoming.confidence.amplification;
  }
  if (incoming.confidence.psychube > confidence.psychube && incoming.evidenceCropUrl) {
    evidenceCropUrl = incoming.evidenceCropUrl;
    confidence.psychube = incoming.confidence.psychube;
    candidates = incoming.candidates;
  }

  const reviewReasons: string[] = [];
  if (confidence.amplification <= 0) reviewReasons.push("amplification");

  return {
    psychubeId: existing.psychubeId,
    amplification,
    needsReview: reviewReasons.length > 0,
    reviewReasons,
    confidence,
    candidates,
    evidenceCropUrl,
    sourceFiles: mergedSources,
  };
}

interface BatchAccumulator {
  charMap: Map<string, RecognizedCharacterItem>;
  pendingCharacters: PendingCharacterCard[];
  psyMap: Map<string, RecognizedPsychubeItem>;
  pendingPsychubes: PendingPsychubeCard[];
  fileSummaries: BatchRecognitionResult["fileSummaries"];
  errors: FileError[];
}

async function processRasterIntoBatch(
  input: RasterInput,
  resources: RecognitionResources,
  acc: BatchAccumulator,
): Promise<void> {
  const tFile = performance.now();
  const { pageKind, charFrames, psychubeFrames } = classifyScreenshot(input.raster, resources);

  if (pageKind === "characters") {
    // Group frames by row so we can reject an entire phantom non-card row (e.g. header bar noise)
    const rowGroups: Rect[][] = [];
    for (const frame of charFrames) {
      const cy = frame.y + frame.h / 2;
      const group = rowGroups.find((g) => Math.abs((g[0]!.y + g[0]!.h / 2) - cy) < frame.h * 0.35);
      if (group) group.push(frame);
      else rowGroups.push([frame]);
    }

    let processedCount = 0;
    for (let rIdx = 0; rIdx < rowGroups.length; rIdx++) {
      const rowFrames = rowGroups[rIdx]!;
      const rowMatches = rowFrames.map((frame) => ({
        frame,
        portrait: matchCharacterPortrait(input.raster, frame, resources.portraits),
      }));
      const rowResolvedCount = rowMatches.filter((m) => m.portrait.charId !== null).length;
      const rowAvgScore =
        rowMatches.reduce((sum, m) => sum + m.portrait.charConfidence, 0) / Math.max(1, rowMatches.length);
      // Skip pure phantom/header-bar rows where zero cards matched and average portrait score is noise
      if (rowResolvedCount === 0 && rowAvgScore < 0.50) {
        continue;
      }

      for (let i = 0; i < rowMatches.length; i++) {
        const { frame, portrait } = rowMatches[i]!;
        processedCount++;

        const levelRes = await recognizeCardLevel(input.raster, frame, resources.levelOcr);
        const levelVal = isResolved(levelRes.field) ? levelRes.field.value : null;
        const levelConf = isResolved(levelRes.field) ? levelRes.field.confidence : 0;

        const charDef = portrait.charId ? charById.get(portrait.charId) : undefined;
        const insightField = recognizeCardInsight(input.raster, frame, resources.insightMasks, {
          levelHint: levelVal,
          maxInsight: charDef?.maxInsight ?? 3,
          yShiftWu: levelRes.yShiftWu,
        });
        const portrayField = recognizeCardPortray(input.raster, frame);

        const insightVal: InsightValue = isResolved(insightField)
          ? insightField.value
          : insightField.candidates[0]?.value ?? (levelVal && levelVal > 50 ? 3 : 0);
        const insightConf = isResolved(insightField) ? insightField.confidence : 0.4;
        const portrayVal: PortrayValue = isResolved(portrayField) ? portrayField.value : 0;
        const portrayConf = isResolved(portrayField) ? portrayField.confidence : 0.4;
        const finalLevel = levelVal ?? 1;

        const cropUrl = input.evidenceCropper?.(frame) ?? null;

        if (!portrait.charId) {
          // Skip unresolved cards from top-clipped partial rows (the adjacent scroll screenshot has them intact)
          if (frame.y < 0.04) {
            continue;
          }
          // Only surface plausible unidentified complete cards in Pending
          if (portrait.candidates.length > 0 && portrait.charConfidence >= 0.38) {
            acc.pendingCharacters.push({
              tempId: `pending-char-${++nextPendingSeq}`,
              sourceFile: input.fileName,
              evidenceCropUrl: cropUrl,
              candidates: portrait.candidates,
              insight: insightVal,
              level: finalLevel,
              portray: portrayVal,
              rawLevelText: levelRes.raw,
            });
          }
          continue;
        }

        const reviewReasons: string[] = [];
        if (portrait.variantStatus !== "resolved") reviewReasons.push("variant");
        if (!isResolved(levelRes.field)) reviewReasons.push("level");
        if (!isResolved(insightField)) reviewReasons.push("insight");
        if (!isResolved(portrayField)) reviewReasons.push("portray");

        // Enforce legality cap check
        const maxInsight = charDef?.maxInsight ?? 3;
        const clampedInsight = Math.min(maxInsight, insightVal) as InsightValue;
        const cap = LEVEL_CAPS[clampedInsight];
        if (finalLevel > cap) {
          reviewReasons.push("level-cap");
        }

        const candidateItem: RecognizedCharacterItem = {
          id: portrait.charId,
          insight: clampedInsight,
          level: Math.min(cap, Math.max(1, finalLevel)),
          portray: portrayVal,
          variant: portrait.variantStatus === "resolved" ? portrait.variantId : null,
          needsReview: reviewReasons.length > 0,
          reviewReasons,
          confidence: {
            character: portrait.charConfidence,
            variant: portrait.variantStatus === "resolved" ? portrait.variantConfidence : 0,
            insight: insightConf,
            level: levelConf,
            portray: portrayConf,
          },
          portraitCandidates: portrait.candidates,
          evidenceCropUrl: cropUrl,
          sourceFiles: [input.fileName],
        };

        const existing = acc.charMap.get(portrait.charId);
        acc.charMap.set(
          portrait.charId,
          existing ? mergeRecognizedCharacter(existing, candidateItem) : candidateItem,
        );
      }
    }
    acc.fileSummaries.push({
      fileName: input.fileName,
      pageKind,
      detectedCards: processedCount,
      elapsedMs: Math.round(performance.now() - tFile),
    });
  } else if (pageKind === "psychubes") {
    for (let i = 0; i < psychubeFrames.length; i++) {
      const frame = psychubeFrames[i]!;
      const idField = matchPsychubeCard(input.raster, frame, resources.psychubes);
      const ampRes = await recognizePsychubeAmplification(input.raster, frame, resources.levelOcr);
      const ampVal: 1 | 2 | 3 | 4 | 5 = isResolved(ampRes.field) ? ampRes.field.value : 1;
      const ampConf = isResolved(ampRes.field) ? ampRes.field.confidence : 0;
      const cropUrl = input.evidenceCropper?.(frame) ?? null;

      if (!isResolved(idField)) {
        acc.pendingPsychubes.push({
          tempId: `pending-psy-${++nextPendingSeq}`,
          sourceFile: input.fileName,
          evidenceCropUrl: cropUrl,
          candidates: idField.candidates,
          amplification: ampVal,
        });
        continue;
      }

      const reviewReasons: string[] = [];
      if (!isResolved(ampRes.field)) reviewReasons.push("amplification");

      const candidateItem: RecognizedPsychubeItem = {
        psychubeId: idField.value,
        amplification: ampVal,
        needsReview: reviewReasons.length > 0,
        reviewReasons,
        confidence: { psychube: idField.confidence, amplification: ampConf },
        candidates: [{ value: idField.value, confidence: idField.confidence }],
        evidenceCropUrl: cropUrl,
        sourceFiles: [input.fileName],
      };

      const existing = acc.psyMap.get(idField.value);
      acc.psyMap.set(
        idField.value,
        existing ? mergeRecognizedPsychube(existing, candidateItem) : candidateItem,
      );
    }
    acc.fileSummaries.push({
      fileName: input.fileName,
      pageKind,
      detectedCards: psychubeFrames.length,
      elapsedMs: Math.round(performance.now() - tFile),
    });
  } else {
    acc.fileSummaries.push({
      fileName: input.fileName,
      pageKind: "unknown",
      detectedCards: 0,
      elapsedMs: Math.round(performance.now() - tFile),
    });
  }
}

export async function recognizeRasterBatch(
  inputs: readonly RasterInput[],
  resources: RecognitionResources,
  onProgress?: (progress: RecognitionProgress) => void,
): Promise<BatchRecognitionResult> {
  const tBatch = performance.now();
  const acc: BatchAccumulator = {
    charMap: new Map(),
    pendingCharacters: [],
    psyMap: new Map(),
    pendingPsychubes: [],
    fileSummaries: [],
    errors: [],
  };

  for (let idx = 0; idx < inputs.length; idx++) {
    const input = inputs[idx]!;
    onProgress?.({
      stage: "processing",
      current: idx + 1,
      total: inputs.length,
      fileName: input.fileName,
      recognizedCharacters: acc.charMap.size,
      recognizedPsychubes: acc.psyMap.size,
    });
    await processRasterIntoBatch(input, resources, acc);
  }

  return {
    characters: [...acc.charMap.values()],
    pendingCharacters: acc.pendingCharacters,
    psychubes: [...acc.psyMap.values()],
    pendingPsychubes: acc.pendingPsychubes,
    fileSummaries: acc.fileSummaries,
    errors: acc.errors,
    totalElapsedMs: Math.round(performance.now() - tBatch),
  };
}

function yieldToMainThread(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** Browser entry point: decodes uploaded File[] one by one to bound peak memory and runs full recognition. */
export async function recognizeScreenshotFiles(
  files: readonly File[],
  onProgress?: (progress: RecognitionProgress) => void,
): Promise<BatchRecognitionResult> {
  onProgress?.({
    stage: "loading-assets",
    current: 0,
    total: files.length,
    recognizedCharacters: 0,
    recognizedPsychubes: 0,
  });

  const [portraits, psychubes, insightMasks, levelOcr] = await Promise.all([
    loadBrowserPortraitPack(),
    loadBrowserPsychubePack(),
    loadBrowserInsightMasks(),
    loadBrowserLevelOcrSession(),
  ]);

  const resources: RecognitionResources = { portraits, psychubes, insightMasks, levelOcr };
  const tBatch = performance.now();
  const acc: BatchAccumulator = {
    charMap: new Map(),
    pendingCharacters: [],
    psyMap: new Map(),
    pendingPsychubes: [],
    fileSummaries: [],
    errors: [],
  };

  for (let i = 0; i < files.length; i++) {
    const file = files[i]!;
    onProgress?.({
      stage: "processing",
      current: i + 1,
      total: files.length,
      fileName: file.name,
      recognizedCharacters: acc.charMap.size,
      recognizedPsychubes: acc.psyMap.size,
    });
    await yieldToMainThread();

    let bitmap: ImageBitmap | null = null;
    try {
      const decoded = await decodeImage({ blob: file, name: file.name });
      bitmap = decoded.bitmap;
      const raster = bitmapToRaster(bitmap);
      await processRasterIntoBatch(
        {
          fileName: file.name,
          raster,
          evidenceCropper: createBrowserCropper(bitmap),
        },
        resources,
        acc,
      );
    } catch (err) {
      acc.errors.push({
        fileName: file.name,
        message: err instanceof Error ? err.message : "Image decode failed",
      });
    } finally {
      if (bitmap) {
        try {
          bitmap.close();
        } catch {
          // ignore
        }
      }
    }
  }

  return {
    characters: [...acc.charMap.values()],
    pendingCharacters: acc.pendingCharacters,
    psychubes: [...acc.psyMap.values()],
    pendingPsychubes: acc.pendingPsychubes,
    fileSummaries: acc.fileSummaries,
    errors: acc.errors,
    totalElapsedMs: Math.round(performance.now() - tBatch),
  };
}
