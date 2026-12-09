import geometryJson from './geometry.json';
import type { CardFrame, GeometryCalibration, RecognitionRaster, Rect } from './contract';

/** DOM-independent raster consumed by the psychube grid locator. */
/** Compatibility name for callers of the psychube-specific locator. */
export type PsychubeRaster = RecognitionRaster;

export interface LocatePsychubesOptions {
  sourceIndex?: number;
  calibration?: GeometryCalibration;
}

export interface PsychubeCardFrame extends CardFrame {
  /** Psychube completeness is intentionally local to ticket 17. */
  complete: true;
  row: number;
  col: number;
}

const DEFAULT_CALIBRATION = geometryJson as GeometryCalibration;

function percentile(values: readonly number[], quantile: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * quantile)));
  return sorted[index];
}

function median(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[middle - 1] + sorted[middle]) / 2
    : sorted[middle];
}

function grayscale(raster: PsychubeRaster): Uint8Array | null {
  const { width, height, data } = raster;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) return null;
  const rawChannels = raster.channels ?? (data.length === width * height ? 1 : 3);
  if (rawChannels !== 1 && rawChannels !== 3 && rawChannels !== 4) return null;
  const channels: 1 | 3 | 4 = rawChannels;
  if (data.length < width * height * channels) return null;

  const gray = new Uint8Array(width * height);
  for (let i = 0, source = 0; i < gray.length; i++, source += channels) {
    if (channels === 1) {
      gray[i] = Math.max(0, Math.min(255, Math.round(data[source] ?? 0)));
      continue;
    }
    const red = data[source] ?? 0;
    const green = data[source + 1] ?? red;
    const blue = data[source + 2] ?? red;
    gray[i] = Math.max(0, Math.min(255, Math.round((red * 299 + green * 587 + blue * 114) / 1000)));
  }
  return gray;
}

function rowLuminanceProfile(gray: Uint8Array, width: number, height: number, x0: number, x1: number): Float32Array {
  const profile = new Float32Array(height);
  const left = Math.max(0, Math.min(width - 1, Math.floor(x0)));
  const right = Math.max(left + 1, Math.min(width, Math.ceil(x1)));
  const span = right - left;
  for (let y = 0; y < height; y += 1) {
    let sum = 0;
    for (let x = left; x < right; x += 1) sum += gray[y * width + x];
    profile[y] = sum / span;
  }
  return profile;
}

function columnLuminanceProfile(gray: Uint8Array, width: number, height: number, y0: number, y1: number): Float32Array {
  const profile = new Float32Array(width);
  const top = Math.max(0, Math.min(height - 1, Math.floor(y0)));
  const bottom = Math.max(top + 1, Math.min(height, Math.ceil(y1)));
  const span = bottom - top;
  for (let x = 0; x < width; x += 1) {
    let sum = 0;
    for (let y = top; y < bottom; y += 1) sum += gray[y * width + x];
    profile[x] = sum / span;
  }
  return profile;
}

interface Run {
  start: number;
  end: number;
}

function runsAbove(profile: Float32Array, threshold: number, minGap: number, minLength: number): Run[] {
  const raw: Run[] = [];
  let start = -1;
  for (let i = 0; i < profile.length; i += 1) {
    if (profile[i] >= threshold) {
      if (start < 0) start = i;
    } else if (start >= 0) {
      raw.push({ start, end: i });
      start = -1;
    }
  }
  if (start >= 0) raw.push({ start, end: profile.length });

  const merged: Run[] = [];
  for (const run of raw) {
    const previous = merged[merged.length - 1];
    if (previous && run.start - previous.end <= minGap) previous.end = run.end;
    else merged.push({ ...run });
  }
  return merged.filter((run) => run.end - run.start >= minLength);
}

/** Merge adjacent luminance fragments that belong to one psychube column. */
function mergeColumnRuns(
  runs: readonly Run[],
  provisionalWidth: number,
  calibration: GeometryCalibration,
): Run[] {
  const locator = calibration.psychube.locator;
  const maxGap = provisionalWidth * locator.supportAlignmentCardWidthRatio;
  const maxMergedWidth = provisionalWidth / locator.fullRunMinWidthRatio;
  const merged: Run[] = [];
  for (const run of runs) {
    const previous = merged[merged.length - 1];
    const combinedWidth = previous ? run.end - previous.start : 0;
    if (previous && run.start - previous.end <= maxGap && combinedWidth <= maxMergedWidth) {
      previous.end = run.end;
    } else {
      merged.push({ ...run });
    }
  }
  return merged;
}

/** Project fragmented runs onto the calibrated column period before phase correction. */
function normalizeColumnRuns(
  runs: readonly Run[],
  cardWidth: number,
  pitch: number,
  calibration: GeometryCalibration,
): Run[] {
  const maxColumns = Math.max(1, calibration.psychube.grid.columns);
  const anchor = [...runs].sort((left, right) =>
    right.end - right.start - (left.end - left.start) || left.start - right.start,
  )[0];
  if (!anchor || !Number.isFinite(pitch) || pitch <= 0) return runs.map((run) => ({ ...run }));

  const groups = new Set<number>();
  for (const run of runs) {
    const center = (run.start + run.end) / 2;
    const index = Math.round((center - anchor.start) / pitch);
    const start = anchor.start + index * pitch;
    if (center >= start && center <= start + cardWidth) groups.add(index);
  }
  const indices = [...groups].sort((left, right) => left - right);
  const limited = indices.length > maxColumns ? indices.slice(0, maxColumns) : indices;
  return limited.map((index) => {
    const start = anchor.start + index * pitch;
    return { start, end: start + cardWidth };
  });
}

function normalized(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function makeFrame(
  x: number,
  y: number,
  width: number,
  height: number,
  rasterWidth: number,
  rasterHeight: number,
  sourceIndex: number,
  row: number,
  col: number,
): PsychubeCardFrame {
  const frame: Rect = {
    x: normalized(x / rasterWidth),
    y: normalized(y / rasterHeight),
    w: normalized(width / rasterWidth),
    h: normalized(height / rasterHeight),
  };
  return { sourceIndex, frame, complete: true, row, col };
}

function detectColumnRuns(
  gray: Uint8Array,
  width: number,
  height: number,
  calibration: GeometryCalibration,
): { runs: Run[]; cardWidth: number; pitch: number } | null {
  const locator = calibration.psychube.locator;
  const profile = columnLuminanceProfile(gray, width, height, height * locator.columnProfileTopImageRatio, height);
  const background = percentile(Array.from(profile), locator.backgroundQuantile);
  const card = percentile(Array.from(profile), locator.foregroundQuantile);
  if (card <= background) return null;
  const threshold = background + (card - background) * locator.columnThresholdFraction;
  const runs = runsAbove(
    profile,
    threshold,
    Math.max(1, Math.round(width * locator.columnRunMaxGapImageRatio)),
    Math.max(1, Math.round(width * locator.columnRunMinLengthImageRatio)),
  );
  if (runs.length === 0) return null;

  const provisionalWidth = Math.max(...runs.map((run) => run.end - run.start));
  const mergedRuns = mergeColumnRuns(runs, provisionalWidth, calibration);
  const edgeInset = width * locator.frameEdgeInsetImageRatio;
  const interiorRuns = mergedRuns.filter((run) => run.start > edgeInset && run.end < width - edgeInset);
  const widthRuns = interiorRuns.length > 0 ? interiorRuns : mergedRuns;
  const maxWidth = Math.max(...widthRuns.map((run) => run.end - run.start));
  const wideRuns = widthRuns.filter((run) => run.end - run.start >= maxWidth * locator.fullRunMinWidthRatio);
  if (wideRuns.length === 0) return null;
  let cardWidth = maxWidth;
  const expectedPitch = cardWidth / calibration.psychube.grid.cardWidthPitchRatio;
  const diffs: number[] = [];
  const centers = wideRuns.map((run) => (run.start + run.end) / 2);
  for (let i = 0; i < centers.length; i += 1) {
    for (let j = i + 1; j < centers.length; j += 1) {
      const distance = centers[j] - centers[i];
      const repeats = Math.max(1, Math.round(distance / expectedPitch));
      const pitch = distance / repeats;
      if (pitch >= cardWidth * locator.pitchMinCardWidthRatio && pitch <= cardWidth * locator.pitchMaxCardWidthRatio) diffs.push(pitch);
    }
  }
  const observedPitch = diffs.length > 0 ? median(diffs) : expectedPitch;
  const spread = diffs.length > 0 ? Math.max(...diffs) - Math.min(...diffs) : Infinity;
  const pitch = diffs.length >= locator.minPitchSamples && spread <= cardWidth * locator.maxPitchSpreadCardWidthRatio ? observedPitch : expectedPitch;
  if (!Number.isFinite(cardWidth) || !Number.isFinite(pitch) || cardWidth <= 0 || pitch <= cardWidth) return null;
  return { runs: normalizeColumnRuns(mergedRuns, cardWidth, pitch, calibration), cardWidth, pitch };
}

function locateColumnStarts(
  runs: readonly Run[],
  cardWidth: number,
  pitch: number,
  rasterWidth: number,
  calibration: GeometryCalibration,
): number[] {
  const locator = calibration.psychube.locator;
  const maxWidth = Math.max(...runs.map((run) => run.end - run.start));
  const wideRuns = runs.filter((run) => run.end - run.start >= maxWidth * locator.fullRunMinWidthRatio && run.start >= 0 && run.end <= rasterWidth);
  const supportRuns = runs.filter((run) => run.end - run.start >= cardWidth * locator.supportRunMinWidthRatio && run.start >= 0 && run.end <= rasterWidth);
  if (wideRuns.length === 0) return [];

  const anchor = [...wideRuns].sort((left, right) => left.start - right.start)[0];
  const supportIndices = supportRuns
    .map((run) => ({ run, index: Math.round((run.start - anchor.start) / pitch) }))
    .filter(({ run, index }) => Math.abs(run.start - (anchor.start + index * pitch)) <= cardWidth * locator.supportAlignmentCardWidthRatio)
    .map(({ index }) => index);
  if (supportIndices.length === 0) return [];

  const minIndex = Math.min(...supportIndices);
  const maxIndex = Math.max(...supportIndices);
  const starts: number[] = [];
  for (let index = minIndex; index <= maxIndex; index += 1) {
    const start = anchor.start + index * pitch;
    if (start >= 0 && start + cardWidth <= rasterWidth) starts.push(start);
  }
  const maxColumns = Math.max(1, calibration.psychube.grid.columns);
  return starts.length > maxColumns ? starts.slice(0, maxColumns) : starts;
}

function columnBoundaryProfile(
  gray: Uint8Array,
  width: number,
  height: number,
  calibration: GeometryCalibration,
): Float32Array {
  const profile = new Float32Array(width);
  const top = Math.max(1, Math.floor(height * calibration.psychube.locator.columnProfileTopImageRatio));
  for (let x = 1; x < width; x += 1) {
    let sum = 0;
    for (let y = top; y < height; y += 1) sum += Math.abs(gray[y * width + x] - gray[y * width + x - 1]);
    profile[x] = sum / Math.max(1, height - top);
  }
  return profile;
}

function correctColumnPhase(
  gray: Uint8Array,
  width: number,
  height: number,
  starts: readonly number[],
  runs: readonly Run[],
  cardWidth: number,
  pitch: number,
  calibration: GeometryCalibration,
): number[] {
  if (starts.length === 0) return [];
  const locator = calibration.psychube.locator;
  const profile = columnBoundaryProfile(gray, width, height, calibration);
  const threshold = percentile(Array.from(profile), locator.columnEdgeGradientQuantile) * locator.columnEdgeGradientFraction;
  const edgeInset = width * locator.frameEdgeInsetImageRatio;
  const radius = cardWidth * locator.columnPhaseSearchCardWidthRatio;
  const strongThreshold = percentile(Array.from(profile), locator.columnEdgeGradientQuantile);
  const luminance = columnLuminanceProfile(gray, width, height, height * locator.columnProfileTopImageRatio, height);
  const luminanceValues = Array.from(luminance);
  const luminanceBackground = percentile(luminanceValues, locator.backgroundQuantile);
  const luminanceForeground = percentile(luminanceValues, locator.foregroundQuantile);
  const luminanceThreshold = luminanceBackground + (luminanceForeground - luminanceBackground) * locator.columnThresholdFraction;
  const columnSupported = (start: number): boolean => {
    const left = Math.max(0, Math.ceil(start + cardWidth * locator.boundaryInsetLeftCardWidthRatio));
    const right = Math.min(width, Math.floor(start + cardWidth * locator.boundaryInsetRightCardWidthRatio));
    let sum = 0;
    for (let x = left; x < right; x += 1) sum += luminance[x];
    return sum / Math.max(1, right - left) >= luminanceThreshold;
  };
  const anchors = starts.map((start) => {
    let bestX = Math.round(start);
    let bestScore = -Infinity;
    for (let x = Math.max(1, Math.ceil(start - radius)); x <= Math.min(width - 2, Math.floor(start + radius)); x += 1) {
      if (profile[x] > bestScore) {
        bestScore = profile[x];
        bestX = x;
      }
    }
    return { x: bestX, score: bestScore };
  }).filter((anchor) => anchor.score >= strongThreshold);
  const maxColumns = Math.max(1, calibration.psychube.grid.columns);
  const minimumAnchors = anchors.length >= locator.minPitchSamples ? locator.minPitchSamples : Math.max(1, locator.minPitchSamples - 1);
  const sequences: Array<{ starts: number[]; support: number; score: number }> = [];
  for (let i = 0; i + minimumAnchors - 1 < anchors.length; i += 1) {
    const sample = anchors.slice(i, i + minimumAnchors);
    const diffs = sample.slice(1).map((anchor, index) => anchor.x - sample[index].x);
    const min = Math.min(...diffs);
    const max = Math.max(...diffs);
    const period = median(diffs);
    if (min < cardWidth * locator.pitchMinCardWidthRatio || max > cardWidth * locator.pitchMaxCardWidthRatio) continue;
    if (max - min > cardWidth * locator.maxPitchSpreadCardWidthRatio) continue;
    let support = sample.length;
    let score = sample.reduce((sum, anchor) => sum + anchor.score, 0);
    while (i + support < anchors.length) {
      const nextDiff = anchors[i + support].x - anchors[i + support - 1].x;
      if (nextDiff < cardWidth * locator.pitchMinCardWidthRatio || nextDiff > cardWidth * locator.pitchMaxCardWidthRatio) break;
      if (Math.abs(nextDiff - period) > cardWidth * locator.maxPitchSpreadCardWidthRatio) break;
      support += 1;
      score += anchors[i + support - 1].score;
    }

    const profileAt = (position: number): number =>
      profile[Math.max(0, Math.min(profile.length - 1, Math.round(position)))] ?? 0;

    let sequenceFirst = sample[0].x;
    const candidateStarts: number[] = [];
    const hasPriorFullRun = runs.some((run) => run.start < sequenceFirst && run.end - run.start >= cardWidth * locator.fullRunMinWidthRatio);
    while (hasPriorFullRun && candidateStarts.length < maxColumns) {
      const previous = sequenceFirst - period;
      if (previous < -edgeInset || previous + cardWidth > width + edgeInset) break;
      if (profileAt(previous) < threshold) break;
      sequenceFirst = previous;
    }
    for (let index = 0; index < support && candidateStarts.length < maxColumns; index += 1) {
      const start = sequenceFirst + index * period;
      if (start >= -edgeInset && start + cardWidth <= width + edgeInset) candidateStarts.push(start);
    }
    while (candidateStarts.length < maxColumns) {
      const next = sequenceFirst + candidateStarts.length * period;
      if (next <= edgeInset || next + cardWidth >= width - edgeInset) break;
      if (!columnSupported(next) && profileAt(next) < threshold) break;
      candidateStarts.push(next);
    }
    const sampleSupport = sample.filter((anchor) => columnSupported(anchor.x)).length;
    if (sampleSupport < minimumAnchors - 1) continue;
    if (candidateStarts.length >= minimumAnchors - 1) sequences.push({ starts: candidateStarts, support: sampleSupport, score });
  }
  if (sequences.length > 0) {
    sequences.sort((left, right) => right.starts.length - left.starts.length || right.support - left.support || right.score - left.score);
    return sequences[0].starts;
  }

  const expectedOrigin = calibration.psychube.grid.originX * width;
  const runSupportTolerance = cardWidth * locator.supportAlignmentCardWidthRatio;
  const hasRunSupport = (start: number): boolean => runs.some((run) => Math.abs(run.start - start) <= runSupportTolerance);
  let bestStarts: number[] = [];
  let bestScore = -Infinity;
  let bestTieDistance = Infinity;
  for (let offset = Math.ceil(-radius); offset <= Math.floor(radius); offset += 1) {
    const phase = starts[0] + offset;
    const firstIndex = Math.ceil((-edgeInset - phase) / pitch);
    const lastIndex = Math.floor((width + edgeInset - cardWidth - phase) / pitch);
    const candidateStarts: number[] = [];
    for (let index = firstIndex; index <= lastIndex && candidateStarts.length < maxColumns; index += 1) candidateStarts.push(phase + index * pitch);
    const supportedStarts = candidateStarts.filter((start) => start >= -edgeInset && start + cardWidth <= width + edgeInset && hasRunSupport(start) && columnSupported(start));
    if (supportedStarts.length === 0) continue;
    const score = supportedStarts.reduce((sum, start) => {
      const idx = Math.max(0, Math.min(profile.length - 1, Math.round(start)));
      return sum + Math.max(0, (profile[idx] ?? 0) - threshold);
    }, 0);
    const tieDistance = Math.abs(supportedStarts[0] - expectedOrigin);
    if (score > bestScore || (score === bestScore && tieDistance < bestTieDistance)) {
      bestStarts = supportedStarts;
      bestScore = score;
      bestTieDistance = tieDistance;
    }
  }
  return bestStarts;
}

interface BoundaryCandidate {
  y: number;
  score: number;
}

function verticalBoundaryProfile(
  gray: Uint8Array,
  width: number,
  height: number,
  columnStarts: readonly number[],
  cardWidth: number,
  calibration: GeometryCalibration,
): Float32Array {
  const profile = new Float32Array(height);
  const locator = calibration.psychube.locator;
  const leftInset = Math.max(1, Math.round(cardWidth * locator.boundaryInsetLeftCardWidthRatio));
  const rightInset = Math.max(leftInset + 1, Math.round(cardWidth * locator.boundaryInsetRightCardWidthRatio));
  for (let y = 1; y < height; y += 1) {
    const gradients: number[] = [];
    for (const start of columnStarts) {
      const x0 = Math.max(0, Math.ceil(start + leftInset));
      const x1 = Math.min(width, Math.floor(start + rightInset));
      let sum = 0;
      for (let x = x0; x < x1; x += 1) sum += gray[y * width + x] - gray[(y - 1) * width + x];
      gradients.push(sum / Math.max(1, x1 - x0));
    }
    profile[y] = median(gradients);
  }
  return profile;
}

function refineTopStart(profile: Float32Array, peak: number, calibration: GeometryCalibration): number {
  const peakValue = profile[peak] ?? 0;
  const locator = calibration.psychube.locator;
  const threshold = Math.max(locator.topRefineMin, peakValue * locator.topRefinePeakFraction);
  let start = peak;
  while (start > 1 && profile[start - 1] >= threshold) start -= 1;
  return start;
}

function topBoundaryCandidates(
  gray: Uint8Array,
  width: number,
  height: number,
  columnStarts: readonly number[],
  cardWidth: number,
  cardHeight: number,
  calibration: GeometryCalibration,
): BoundaryCandidate[] {
  const locator = calibration.psychube.locator;
  const boundary = verticalBoundaryProfile(gray, width, height, columnStarts, cardWidth, calibration);
  const luminance = rowLuminanceProfile(
    gray,
    width,
    height,
    Math.min(...columnStarts),
    Math.max(...columnStarts) + cardWidth,
  );
  const positive = Array.from(boundary).filter((value) => value > 0);
  const threshold = Math.max(locator.topGradientMin, percentile(positive, locator.topGradientQuantile) * locator.topGradientFraction);
  const lookAhead = Math.max(1, Math.round(cardHeight * locator.topLookAheadCardHeightRatio));
  const candidates: BoundaryCandidate[] = [];
  for (let y = 2; y < height - 2; y += 1) {
    const score = boundary[y];
    if (score < threshold || score < boundary[y - 1] || score < boundary[y + 1]) continue;
    const before = luminance[Math.max(0, y - 1)] ?? 0;
    const after = luminance[Math.min(height - 1, y + lookAhead)] ?? 0;
    if (after - before < locator.topLuminanceDeltaMin) continue;
    candidates.push({ y: refineTopStart(boundary, y, calibration), score });
  }
  return candidates.filter((candidate, index, all) =>
    index === all.findIndex((other) => Math.abs(other.y - candidate.y) <= cardWidth * calibration.psychube.locator.boundaryDedupeCardWidthRatio),
  );
}

function selectRowStarts(
  candidates: readonly BoundaryCandidate[],
  expectedPitch: number,
  cardHeight: number,
  height: number,
  calibration: GeometryCalibration,
): number[] {
  if (candidates.length === 0) return [];
  const locator = calibration.psychube.locator;
  const tolerance = Math.max(
    expectedPitch * locator.rowPitchToleranceRatio,
    cardHeight * locator.rowPitchMinToleranceCardHeightRatio,
  );
  let best: BoundaryCandidate[] = [];
  let bestMinimumScore = -Infinity;
  let bestTotalScore = -Infinity;
  for (const first of candidates) {
    const sequence: BoundaryCandidate[] = [first];
    for (let step = 1; ; step += 1) {
      const target = first.y + step * expectedPitch;
      if (target >= height) break;
      const match = candidates
        .filter((candidate) => Math.abs(candidate.y - target) <= tolerance)
        .sort((left, right) => right.score - left.score || Math.abs(left.y - target) - Math.abs(right.y - target))[0];
      if (!match) break;
      if (sequence.some((candidate) => candidate.y === match.y)) break;
      sequence.push(match);
    }
    const minimumScore = Math.min(...sequence.map((candidate) => candidate.score));
    const totalScore = sequence.reduce((sum, candidate) => sum + candidate.score, 0);
    if (
      sequence.length > best.length
      || (sequence.length === best.length && minimumScore > bestMinimumScore)
      || (sequence.length === best.length && minimumScore === bestMinimumScore && totalScore > bestTotalScore)
    ) {
      best = sequence;
      bestMinimumScore = minimumScore;
      bestTotalScore = totalScore;
    }
  }
  return best.map((candidate) => candidate.y).sort((left, right) => left - right);
}

function bottomEdgeStrength(
  profile: Float32Array,
  start: number,
  cardHeight: number,
  calibration: GeometryCalibration,
): number {
  const locator = calibration.psychube.locator;
  const from = Math.max(1, Math.round(start + cardHeight * locator.bottomSearchStartCardHeightRatio));
  const to = Math.min(profile.length - 1, Math.round(start + cardHeight * locator.bottomSearchEndCardHeightRatio));
  let strongest = 0;
  for (let y = from; y <= to; y += 1) { strongest = Math.max(strongest, -profile[y]); }
  return strongest;
}

/**
 * Locate complete psychube cards in one raster.
 * The input is normally the output of ticket 05 decoding; provenance is kept
 * through sourceIndex and no ID/amplification recognition is performed here.
 */
export function locatePsychubes(
  raster: PsychubeRaster,
  options: LocatePsychubesOptions = {},
): PsychubeCardFrame[] {
  const gray = grayscale(raster);
  if (!gray) return [];
  const calibration = options.calibration ?? DEFAULT_CALIBRATION;
  const locator = calibration.psychube.locator;
  const columns = detectColumnRuns(gray, raster.width, raster.height, calibration);
  if (!columns) return [];
  let cardWidth = columns.cardWidth;
  let cardHeight = cardWidth / calibration.psychube.grid.cardAspectWidthHeight;
  let columnPitch = columns.pitch;
  let columnStarts = locateColumnStarts(
    columns.runs,
    cardWidth,
    columnPitch,
    raster.width,
    calibration,
  );
  if (columnStarts.length === 0) return [];
  columnStarts = correctColumnPhase(gray, raster.width, raster.height, columnStarts, columns.runs, cardWidth, columnPitch, calibration);
  const observedColumnSpacings = columnStarts.slice(1).map((start, index) => start - columnStarts[index]);
  if (observedColumnSpacings.length > 0) {
    cardWidth = median(observedColumnSpacings) * calibration.psychube.grid.cardWidthPitchRatio;
    cardHeight = cardWidth / calibration.psychube.grid.cardAspectWidthHeight;
  }

  let expectedRowPitch = cardHeight / calibration.psychube.grid.cardHeightRowPitchRatio;
  let starts = selectRowStarts(
    topBoundaryCandidates(gray, raster.width, raster.height, columnStarts, cardWidth, cardHeight, calibration),
    expectedRowPitch,
    cardHeight,
    raster.height,
    calibration,
  );
  const rowSpacings = starts.slice(1).map((start, index) => start - starts[index]);
  if (rowSpacings.length > 0) {
    const observedRowPitch = median(rowSpacings);
    cardHeight = observedRowPitch * calibration.psychube.grid.cardHeightRowPitchRatio;
    cardWidth = cardHeight * calibration.psychube.grid.cardAspectWidthHeight;
    columnPitch = cardWidth / calibration.psychube.grid.cardWidthPitchRatio;
    // Preserve the first-pass detected columns while refining row-derived card size.
    // Re-running run-based column detection here can discard a valid edge column
    // when the refined width differs by a fraction of a pixel.
    columnStarts = correctColumnPhase(gray, raster.width, raster.height, columnStarts, columns.runs, cardWidth, columnPitch, calibration);
    expectedRowPitch = cardHeight / calibration.psychube.grid.cardHeightRowPitchRatio;
    starts = selectRowStarts(
      topBoundaryCandidates(gray, raster.width, raster.height, columnStarts, cardWidth, cardHeight, calibration),
      expectedRowPitch,
      cardHeight,
      raster.height,
      calibration,
    );
  }
  const boundary = verticalBoundaryProfile(gray, raster.width, raster.height, columnStarts, cardWidth, calibration);
  const bottomThreshold = Math.max(locator.bottomGradientMin, percentile(Array.from(boundary).filter((value) => value < 0).map((value) => -value), locator.bottomGradientQuantile) * locator.bottomGradientFraction);
  const completenessWidth = Math.min(columns.cardWidth, cardWidth);
  const completenessHeight = completenessWidth / calibration.psychube.grid.cardAspectWidthHeight;
  const completenessPitch = completenessHeight / calibration.psychube.grid.cardHeightRowPitchRatio;
  const normalizedRowStarts = starts.map((start, index) =>
    index === 0 ? start : Math.round(starts[0] + index * completenessPitch),
  );
  const boundHeight = Math.floor(completenessHeight);
  const completeRows = normalizedRowStarts.filter((start) => {
    const strength = bottomEdgeStrength(boundary, start, cardHeight, calibration);
    return start >= 0
      && start + boundHeight <= raster.height
      && strength >= bottomThreshold;
  });

  const sourceIndex = options.sourceIndex ?? 0;
  const result: PsychubeCardFrame[] = [];
  completeRows.forEach((row, rowIndex) => {
    columnStarts.forEach((x, colIndex) => {
      if (x < 0 || x + cardWidth > raster.width) return;
      result.push(makeFrame(
        x,
        row,
        cardWidth,
        cardHeight,
        raster.width,
        raster.height,
        sourceIndex,
        rowIndex,
        colIndex,
      ));
    });
  });
  return result;
}

/** Alias matching the ticket's noun-first naming. */
export const locatePsychubeCards = locatePsychubes;
