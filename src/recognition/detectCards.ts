/**
 * Production character-card locator (ticket 09).
 *
 * The locator fits one six-column lattice and its repeated row period directly
 * from raster luminance structure. It does not consume OCR boxes or any card
 * completeness/visibility evidence: every returned frame is an inferred full-card candidate.
 */
import geometryJson from './geometry.json';
import type { CardFrame, GeometryCalibration, RecognitionRaster, Rect } from './contract';

export const MAX_WORKING_PIXELS = 600_000;
export const MAX_CANDIDATES = 48;

export interface DetectCardsOptions {
  sourceIndex?: number;
  calibration?: GeometryCalibration;
}

export type DetectCardsResult =
  | { status: 'ok'; frames: CardFrame[] }
  | {
    status: 'over-budget';
    frames: [];
    budget: 'pixels' | 'candidates';
    actual: number;
    limit: number;
  };

interface ColumnGrid {
  left: number;
  cardWidth: number;
  pitch: number;
  cardWidthPitchRatio: number;
  score: number;
}

interface RowRun {
  start: number;
  end: number;
}

interface RowPlacement {
  run: RowRun;
  top: number;
  bottom: number;
  trustedBottom: boolean;
}

interface RowGrid {
  cardHeight: number;
  pitch: number;
  placements: RowPlacement[];
}

interface RowProfile {
  raw: Float32Array;
  bottomEdge: Float32Array;
  smoothed: Float32Array;
}

const DEFAULT_CALIBRATION = geometryJson as GeometryCalibration;
const COLUMN_COUNT = 6;

/**
 * Locate every visible character-card candidate in a bounded raster.
 *
 * The input is intentionally a raster rather than OCR output: OCR is a field
 * extractor and cannot be a geometry dependency. A frame is never clipped to
 * the image here; ticket 21 intersects it with the runtime viewport.
 */
export function detectCards(
  raster: RecognitionRaster,
  options: DetectCardsOptions = {},
): DetectCardsResult {
  const dimensions = validDimensions(raster);
  if (dimensions === null) return { status: 'ok', frames: [] };
  const { width, height, pixels } = dimensions;
  if (pixels > MAX_WORKING_PIXELS) {
    return {
      status: 'over-budget',
      frames: [],
      budget: 'pixels',
      actual: pixels,
      limit: MAX_WORKING_PIXELS,
    };
  }

  const channels = resolveChannels(raster, pixels);
  if (channels === null || raster.data.length < pixels * channels) return { status: 'ok', frames: [] };

  const gray = toGrayscale(raster.data, pixels, channels);
  const calibration = options.calibration ?? DEFAULT_CALIBRATION;
  const locator = calibration.character.locator;
  const background = histogramQuantile(gray, locator.backgroundQuantile);
  const foreground = histogramQuantile(gray, locator.foregroundQuantile);
  const contrast = Math.max(1, foreground - background);
  const signal = normalizedLuminance(gray, background, contrast);
  const columns = fitColumnGrid(
    columnProfile(signal, width, height, calibration),
    width,
    calibration,
  );
  if (columns === null) return { status: 'ok', frames: [] };

  const rows = fitRowGrid(
    rowProfile(signal, gray, width, height, columns, calibration),
    columns.cardWidth,
    background,
    calibration,
  );
  if (rows === null || rows.placements.length === 0) return { status: 'ok', frames: [] };

  const columnCount = calibration.character.grid.columns || COLUMN_COUNT;
  const candidateCount = rows.placements.length * columnCount;
  if (candidateCount > MAX_CANDIDATES) {
    return {
      status: 'over-budget',
      frames: [],
      budget: 'candidates',
      actual: candidateCount,
      limit: MAX_CANDIDATES,
    };
  }

  const sourceIndex = options.sourceIndex ?? 0;
  const frames: CardFrame[] = [];
  rows.placements.forEach((placement) => {
    for (let column = 0; column < columnCount; column += 1) {
      const left = columns.left + column * columns.pitch;
      frames.push({
        sourceIndex,
        frame: normalizedFrame(
          left,
          placement.top,
          columns.cardWidth,
          placement.bottom - placement.top,
          width,
          height,
        ),
      });
    }
  });

  return { status: 'ok', frames };
}

function validDimensions(
  raster: RecognitionRaster,
): { width: number; height: number; pixels: number } | null {
  if (!Number.isSafeInteger(raster.width) || !Number.isSafeInteger(raster.height)) return null;
  if (raster.width <= 0 || raster.height <= 0) return null;
  const pixels = raster.width * raster.height;
  if (!Number.isSafeInteger(pixels)) return null;
  return { width: raster.width, height: raster.height, pixels };
}

function resolveChannels(raster: RecognitionRaster, pixels: number): 1 | 3 | 4 | null {
  if (raster.channels !== undefined) {
    return raster.channels === 1 || raster.channels === 3 || raster.channels === 4
      ? raster.channels
      : null;
  }
  if (raster.data.length === pixels) return 1;
  if (raster.data.length >= pixels * 4) return 4;
  if (raster.data.length >= pixels * 3) return 3;
  return null;
}

function toGrayscale(
  data: ArrayLike<number>,
  pixels: number,
  channels: 1 | 3 | 4,
): Uint8Array {
  const gray = new Uint8Array(pixels);
  for (let pixel = 0, source = 0; pixel < pixels; pixel += 1, source += channels) {
    if (channels === 1) {
      gray[pixel] = clampByte(data[source] ?? 0);
      continue;
    }
    const red = data[source] ?? 0;
    const green = data[source + 1] ?? red;
    const blue = data[source + 2] ?? red;
    gray[pixel] = clampByte((red * 299 + green * 587 + blue * 114) / 1000);
  }
  return gray;
}

function clampByte(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)));
}

function histogramQuantile(gray: Uint8Array, quantile: number): number {
  const histogram = new Uint32Array(256);
  for (const value of gray) histogram[value] += 1;
  const target = Math.floor((gray.length - 1) * quantile);
  let seen = 0;
  for (let value = 0; value < histogram.length; value += 1) {
    seen += histogram[value];
    if (seen > target) return value;
  }
  return 255;
}

function normalizedLuminance(
  gray: Uint8Array,
  background: number,
  contrast: number,
): Float32Array {
  const signal = new Float32Array(gray.length);
  for (let index = 0; index < gray.length; index += 1) {
    signal[index] = Math.max(0, Math.min(1, (gray[index] - background) / contrast));
  }
  return signal;
}

function columnProfile(
  signal: Float32Array,
  width: number,
  height: number,
  calibration: GeometryCalibration,
): Float32Array {
  const profile = new Float32Array(width);
  for (let x = 0; x < width; x += 1) {
    let total = 0;
    for (let y = 0; y < height; y += 1) total += signal[y * width + x];
    profile[x] = total / height;
  }
  return smooth(profile, Math.max(1, Math.round(width * calibration.character.locator.columnProfileSmoothImageRatio)));
}

function rowProfile(
  signal: Float32Array,
  gray: Uint8Array,
  width: number,
  height: number,
  columns: ColumnGrid,
  calibration: GeometryCalibration,
): RowProfile {
  const profile = new Float32Array(height);
  const bottomEdge = new Float32Array(height);
  const bottomInset = columns.cardWidth * calibration.character.locator.bottomEdgeSampleInsetCardWidthRatio;
  for (let y = 0; y < height; y += 1) {
    let total = 0;
    let samples = 0;
    let edgeTotal = 0;
    let edgeSamples = 0;
    for (let column = 0; column < COLUMN_COUNT; column += 1) {
      const left = Math.max(0, Math.round(columns.left + column * columns.pitch));
      const right = Math.min(width, Math.round(columns.left + column * columns.pitch + columns.cardWidth));
      for (let x = left; x < right; x += 1) {
        total += signal[y * width + x];
        samples += 1;
      }
      const edgeLeft = Math.max(left, Math.round(left + bottomInset));
      const edgeRight = Math.min(right, Math.round(right - bottomInset));
      for (let x = edgeLeft; x < edgeRight; x += 1) {
        edgeTotal += gray[y * width + x]!;
        edgeSamples += 1;
      }
    }
    profile[y] = samples === 0 ? 0 : total / samples;
    bottomEdge[y] = edgeSamples === 0 ? 0 : edgeTotal / edgeSamples;
  }
  return {
    raw: profile,
    bottomEdge,
    smoothed: smooth(profile, Math.max(1, Math.round(columns.cardWidth * calibration.character.locator.rowProfileSmoothCardWidthRatio))),
  };
}

function fitColumnGrid(
  profile: Float32Array,
  width: number,
  calibration: GeometryCalibration,
): ColumnGrid | null {
  const columns = calibration.character.grid.columns || COLUMN_COUNT;
  const cardWidthPitchRatio = calibration.character.grid.cardWidthPitchRatio;
  if (columns !== COLUMN_COUNT || !(cardWidthPitchRatio > 0 && cardWidthPitchRatio < 1)) return null;

  const prefix = prefixSum(profile);
  const locator = calibration.character.locator;
  const minCardWidth = Math.max(4, Math.round(width * locator.columnMinCardWidthImageRatio));
  const maxCardWidth = Math.min(
    Math.round(width * locator.columnMaxCardWidthImageRatio),
    Math.floor(width / locator.columnMaxCardWidthCountRatio),
  );
  const widthStep = Math.max(1, Math.round(width * locator.columnSearchStepImageRatio));
  const phaseStep = Math.max(1, Math.round(width * locator.columnSearchStepImageRatio));
  let best: ColumnGrid | null = null;

  for (let cardWidth = minCardWidth; cardWidth <= maxCardWidth; cardWidth += widthStep) {
    for (let left = -cardWidth * 0.15; left <= width - cardWidth * 0.85; left += phaseStep) {
      const score = scoreColumnGrid(prefix, profile, width, columns, left, cardWidth, cardWidthPitchRatio, locator);
      if (score === null) continue;
      const pitch = cardWidth / cardWidthPitchRatio;
      if (best === null || score > best.score) best = { left, cardWidth, pitch, cardWidthPitchRatio, score };
    }
  }

  if (best !== null) {
    // Refine only around the raster-derived coarse optimum. The quarter-step
    // subdivision improves narrow-gap phase without introducing a layout prior.
    // The calibrated ratio is a search center, not a layout branch: a
    // raster can expose a slightly different card/pitch phase after scaling.
    const localStep = Math.max(0.5, widthStep / 4);
    const coarse = best;
    const localWidthStart = Math.max(minCardWidth, coarse.cardWidth - widthStep);
    const localWidthEnd = Math.min(maxCardWidth, coarse.cardWidth + widthStep);
    const localLeftStart = coarse.left - widthStep;
    const localLeftEnd = coarse.left + widthStep;
    const ratioRange = Math.max(0, locator.columnPitchRatioSearchRange);
    const ratioStep = Math.max(0.0001, locator.columnPitchRatioSearchStep);
    const ratioStart = Math.max(0.01, cardWidthPitchRatio - ratioRange);
    const ratioEnd = Math.min(0.99, cardWidthPitchRatio + ratioRange);
    for (let ratio = ratioStart; ratio <= ratioEnd + 1e-9; ratio += ratioStep) {
      for (let cardWidth = localWidthStart; cardWidth <= localWidthEnd + 1e-6; cardWidth += localStep) {
        for (let left = localLeftStart; left <= localLeftEnd + 1e-6; left += localStep) {
          const score = scoreColumnGrid(prefix, profile, width, columns, left, cardWidth, ratio, locator);
          if (score === null || score <= best.score) continue;
          best = { left, cardWidth, pitch: cardWidth / ratio, cardWidthPitchRatio: ratio, score };
        }
      }
    }
  }

  return best !== null && best.score >= locator.columnMinContrast ? best : null;
}

function scoreColumnGrid(
  prefix: Float64Array,
  profile: Float32Array,
  width: number,
  columns: number,
  left: number,
  cardWidth: number,
  cardWidthPitchRatio: number,
  locator: GeometryCalibration['character']['locator'],
): number | null {
  const pitch = cardWidth / cardWidthPitchRatio;
  let cardTotal = 0;
  let cardSamples = 0;
  let gapTotal = 0;
  let gapSamples = 0;
  for (let column = 0; column < columns; column += 1) {
    const cardLeft = left + column * pitch;
    const cardRight = cardLeft + cardWidth;
    const visibleLeft = Math.max(0, cardLeft);
    const visibleRight = Math.min(width, cardRight);
    const visibleWidth = visibleRight - visibleLeft;
    if (visibleWidth < cardWidth * locator.columnMinVisibleCardRatio) return null;
    if (visibleWidth > 0) {
      cardTotal += sumRange(prefix, visibleLeft, visibleRight);
      cardSamples += visibleWidth;
    }
    if (column + 1 < columns) {
      const gapLeft = Math.max(0, cardRight);
      const gapRight = Math.min(width, left + (column + 1) * pitch);
      if (gapRight > gapLeft) {
        gapTotal += sumRange(prefix, gapLeft, gapRight);
        gapSamples += gapRight - gapLeft;
      }
    }
  }
  if (cardSamples < cardWidth * locator.columnMinVisibleCardCount) return null;
  const cardMean = cardTotal / cardSamples;
  const gapMean = gapTotal / Math.max(1, gapSamples);
  const edgeScore = columnBoundaryGradientScore(profile, left, cardWidth, pitch, columns);
  return cardMean - gapMean + edgeScore * locator.columnEdgeGradientWeight;
}

function columnBoundaryGradientScore(
  profile: Float32Array,
  left: number,
  cardWidth: number,
  pitch: number,
  columns: number,
): number {
  let total = 0;
  for (let column = 0; column < columns; column += 1) {
    const cardLeft = Math.max(1, Math.min(profile.length - 1, Math.round(left + column * pitch)));
    const cardRight = Math.max(1, Math.min(profile.length - 1, Math.round(left + column * pitch + cardWidth)));
    total += Math.abs(profile[cardLeft]! - profile[cardLeft - 1]!);
    total += Math.abs(profile[cardRight]! - profile[cardRight - 1]!);
  }
  return total / Math.max(1, columns * 2);
}

function fitRowGrid(
  profile: RowProfile,
  cardWidth: number,
  background: number,
  calibration: GeometryCalibration,
): RowGrid | null {
  const locator = calibration.character.locator;
  const low = quantile(profile.smoothed, locator.backgroundQuantile);
  const high = quantile(profile.smoothed, locator.foregroundQuantile);
  if (!(high > low)) return null;
  const minLength = Math.max(3, Math.round(cardWidth * locator.rowMinLengthCardWidthRatio));
  const mergeGap = Math.max(1, Math.round(cardWidth * locator.rowMergeGapCardWidthRatio));
  const rowGapRatio = Math.max(0.01, calibration.character.grid.rowGapCardHeightRatio);
  const candidates: Array<{ runs: RowRun[]; score: number }> = [];
  const boundaryRadius = Math.max(1, Math.round(cardWidth * locator.rowBoundaryRefineRadiusCardWidthRatio));

  for (const fraction of locator.rowThresholdFractions) {
    const threshold = low + (high - low) * fraction;
    const supportRuns = runsAbove(profile.smoothed, threshold, minLength, mergeGap);
    const runs = refineRowRuns(profile.raw, supportRuns, threshold, boundaryRadius)
      .filter((run) => run.end - run.start >= minLength);
    if (runs.length === 0) continue;
    const longest = Math.max(...runs.map((run) => run.end - run.start));
    const gaps = runs.slice(1).map((run, index) => run.start - runs[index].end).filter((gap) => gap > 0);
    const gapFit = gaps.length === 0
      ? 0.5
      : gaps.reduce((total, gap) => {
        const expected = Math.max(1, longest * rowGapRatio);
        return total + Math.exp(-Math.abs(Math.log((gap + 1) / (expected + 1))));
      }, 0) / gaps.length;
    const score = gapFit
      + Math.min(locator.rowScoreMaxLongest, longest / Math.max(1, cardWidth) * locator.rowScoreLongestRatio)
      - Math.max(0, runs.length - 4) * locator.rowScoreExtraRowPenalty;
    candidates.push({ runs, score });
  }

  const selected = candidates.sort((left, right) => right.score - left.score)[0];
  if (selected === undefined) return null;
  const runs = selected.runs;
  const longest = Math.max(...runs.map((run) => run.end - run.start));
  const gapHeights = runs.slice(1)
    .map((run, index) => run.start - runs[index].end)
    .filter((gap) => gap > cardWidth * locator.rowGapMinCardWidthRatio)
    .map((gap) => gap / rowGapRatio)
    .filter((candidate) => candidate >= longest * locator.rowGapHeightMinLongestRatio
      && candidate <= longest * locator.rowGapHeightMaxLongestRatio);
  const cardHeight = gapHeights.length > 0
    ? Math.max(longest, median(gapHeights))
    : longest;
  if (!(cardHeight > 0)) return null;

  const pitch = cardHeight / calibration.character.grid.cardHeightRowPitchRatio;
  const firstRun = runs[0];
  const firstTrustedBottom = runs.length > 1
    || firstRun.end - firstRun.start >= cardHeight * locator.rowTrustedBottomVisibleRatio;
  let previousTop = firstTrustedBottom ? firstRun.end - cardHeight : firstRun.start;
  const placements: RowPlacement[] = [];
  runs.forEach((run, rowIndex) => {
    const expectedTop = rowIndex === 0 ? previousTop : previousTop + pitch;
    const observedTop = rowIndex === 0
      ? expectedTop
      : alignRowTop(expectedTop, run.start, cardHeight, locator.rowAlignmentToleranceCardHeightRatio);
    const trustedBottom = rowIndex < runs.length - 1
      || run.end - run.start >= cardHeight * locator.rowTrustedBottomVisibleRatio;
    // The row profile is already a six-column aggregate. For a trusted row, use
    // its strongest downward edge within the existing boundary-refine radius;
    // support end remains the row/period signal, not the WU bottom itself.
    const nextRun = runs[rowIndex + 1];
    const nextObservedTop = nextRun === undefined
      ? undefined
      : alignRowTop(observedTop + pitch, nextRun.start, cardHeight, locator.rowAlignmentToleranceCardHeightRatio);
    const nextTrustedBottom = nextRun !== undefined
      && (rowIndex + 1 < runs.length - 1 || nextRun.end - nextRun.start >= cardHeight * locator.rowTrustedBottomVisibleRatio);
    const nextTop = nextRun === undefined
      ? undefined
      : nextTrustedBottom ? nextRun.end - cardHeight : nextObservedTop;
    const phaseBottom = nextTop !== undefined
      ? observedTop + (nextTop - observedTop) * calibration.character.grid.cardHeightRowPitchRatio
      : undefined;
    const bottom = trustedBottom
      ? estimateDrawnBottom(profile.bottomEdge, run.end, cardWidth, locator.rowBoundaryRefineRadiusCardWidthRatio, background, locator.bottomEdgeSharpTransitionRatio, phaseBottom, { min: locator.rowPhaseCorrectionMinCardWidthRatio, max: locator.rowPhaseCorrectionMaxCardWidthRatio, maxTrailingDropRatio: locator.rowPhaseMaxTrailingDropRatio, riseBlend: locator.rowPhaseRiseBlend })
      : observedTop + cardHeight;
    const top = trustedBottom ? run.end - cardHeight : observedTop;
    placements.push({ run, top, bottom, trustedBottom });
    previousTop = top;
  });
  return { cardHeight, pitch, placements };
}

function refineRowRuns(
  raw: Float32Array,
  runs: readonly RowRun[],
  threshold: number,
  radius: number,
): RowRun[] {
  return runs.map((run) => {
    let start = run.start;
    const startMin = Math.max(0, run.start - radius);
    for (let index = startMin; index < run.start; index += 1) {
      if (raw[index] >= threshold) {
        start = index;
        break;
      }
    }
    let end = run.end;
    const endMax = Math.min(raw.length, run.end + radius);
    for (let index = run.end; index < endMax; index += 1) {
      if (raw[index] < threshold) {
        end = index;
        break;
      }
      end = index + 1;
    }
    return { start, end };
  });
}

function estimateDrawnBottom(
  profile: Float32Array,
  supportEnd: number,
  cardWidth: number,
  boundaryRadiusRatio: number,
  background: number,
  sharpTransitionRatio: number,
  phaseBottom: number | undefined,
  phaseCorrectionRatio: { min: number; max: number; maxTrailingDropRatio: number; riseBlend: number },
): number {
  const radius = Math.max(1, cardWidth * boundaryRadiusRatio);
  const start = Math.max(1, Math.floor(supportEnd - radius));
  const end = Math.min(profile.length - 1, Math.ceil(supportEnd + radius));
  const crossings: number[] = [];
  let strongestDrop = 0;
  let strongestEnd = supportEnd;
  let strongestRise = 0;
  let strongestRiseEnd = supportEnd;
  for (let row = start; row <= end; row += 1) {
    const previous = profile[row - 1]!;
    const current = profile[row]!;
    const drop = previous - current;
    const rise = current - previous;
    if (drop > strongestDrop) {
      strongestDrop = drop;
      strongestEnd = row;
    }
    if (rise > strongestRise) {
      strongestRise = rise;
      strongestRiseEnd = row;
    }
    if (drop > 0 && previous > background && current <= background) {
      const fraction = Math.max(0, Math.min(1, (previous - background) / drop));
      crossings.push(row - 1 + fraction);
    }
  }
  const trailingDrop = strongestEnd < end ? Math.max(0, profile[strongestEnd]! - profile[strongestEnd + 1]!) : 0;
  const trailingDropRatio = strongestDrop > 0 ? trailingDrop / strongestDrop : 0;
  const broadEdge = strongestDrop > 0 && trailingDropRatio >= sharpTransitionRatio;
  if (crossings.length > 0 && strongestDrop > 0 && !broadEdge) {
    return crossings.reduce((nearest, value) => Math.abs(value - supportEnd) < Math.abs(nearest - supportEnd) ? value : nearest);
  }
  if (strongestDrop <= 0) return supportEnd;
  // A repeated-row phase is stronger than a broad, multi-pixel decorative
  // falloff when both estimates are close. The phase comes from this raster's
  // own row period; it is not a sample-specific pixel offset.
  if (phaseBottom !== undefined
    && broadEdge
    && trailingDropRatio <= phaseCorrectionRatio.maxTrailingDropRatio
    && strongestEnd + 0.5 > phaseBottom
    && strongestEnd + 0.5 - phaseBottom >= cardWidth * phaseCorrectionRatio.min
    && strongestEnd + 0.5 - phaseBottom <= cardWidth * phaseCorrectionRatio.max) {
    const riseBlend = Math.max(0, Math.min(1, phaseCorrectionRatio.riseBlend));
    return phaseBottom * riseBlend + strongestRiseEnd * (1 - riseBlend);
  }
  // A row transition is observed between adjacent pixel centers; the half-pixel
  // boundary is the fallback estimate when the local profile never crosses background.
  return Math.max(supportEnd - radius, Math.min(supportEnd + radius, strongestEnd + 0.5));
}

function alignRowTop(
  expected: number,
  observed: number,
  cardHeight: number,
  toleranceRatio: number,
): number {
  return Math.abs(expected - observed) <= cardHeight * toleranceRatio ? observed : expected;
}

function runsAbove(
  profile: Float32Array,
  threshold: number,
  minLength: number,
  mergeGap: number,
): RowRun[] {
  const raw: RowRun[] = [];
  let start = -1;
  for (let index = 0; index < profile.length; index += 1) {
    if (profile[index] >= threshold) {
      if (start < 0) start = index;
    } else if (start >= 0) {
      raw.push({ start, end: index });
      start = -1;
    }
  }
  if (start >= 0) raw.push({ start, end: profile.length });

  const merged: RowRun[] = [];
  for (const run of raw) {
    const previous = merged.at(-1);
    if (previous !== undefined && run.start - previous.end <= mergeGap) previous.end = run.end;
    else merged.push({ ...run });
  }
  return merged.filter((run) => run.end - run.start >= minLength);
}

function normalizedFrame(
  left: number,
  top: number,
  width: number,
  height: number,
  imageWidth: number,
  imageHeight: number,
): Rect {
  return {
    x: left / imageWidth,
    y: top / imageHeight,
    w: width / imageWidth,
    h: height / imageHeight,
  };
}

function prefixSum(values: ArrayLike<number>): Float64Array {
  const prefix = new Float64Array(values.length + 1);
  for (let index = 0; index < values.length; index += 1) prefix[index + 1] = prefix[index] + values[index];
  return prefix;
}

function sumRange(prefix: Float64Array, left: number, right: number): number {
  const start = Math.max(0, Math.min(prefix.length - 1, Math.round(left)));
  const end = Math.max(start, Math.min(prefix.length - 1, Math.round(right)));
  return prefix[end] - prefix[start];
}

function smooth(values: ArrayLike<number>, radius: number): Float32Array {
  const result = new Float32Array(values.length);
  let total = 0;
  for (let index = 0; index < values.length; index += 1) {
    total += values[index] ?? 0;
    if (index >= radius) total -= values[index - radius] ?? 0;
    result[index] = total / Math.min(index + 1, radius);
  }
  return result;
}

function quantile(values: ArrayLike<number>, quantileValue: number): number {
  const sorted = Array.from(values).sort((left, right) => left - right);
  if (sorted.length === 0) return 0;
  return sorted[Math.max(0, Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * quantileValue)))] ?? 0;
}

function median(values: readonly number[]): number {
  const sorted = [...values].sort((left, right) => left - right);
  if (sorted.length === 0) return 0;
  const middle = sorted.length >> 1;
  return sorted.length % 2 === 0
    ? (sorted[middle - 1] + sorted[middle]) / 2
    : sorted[middle];
}
