import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import sharp from 'sharp';
import geometry from '../src/recognition/geometry.json';
import {
  detectCards,
  MAX_CANDIDATES,
  MAX_WORKING_PIXELS,
} from '../src/recognition/detectCards';
import type {
  CardFrame,
  GeometryCalibration,
  RecognitionRaster,
} from '../src/recognition/contract';

const ROOT = path.resolve(import.meta.dirname, '..');
const HEIC_CACHE = path.join(tmpdir(), 'r1999-box-rubbing-heic-cache');
const CALIBRATION = geometry as GeometryCalibration;
const HAS_SIPS = (() => {
  if (process.platform !== 'darwin') return false;
  try {
    execFileSync('sips', ['--help'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

function raster(width: number, height: number, rows: readonly number[], cardWidth: number, cardHeight: number): RecognitionRaster {
  const data = new Uint8Array(width * height);
  data.fill(20);
  const pitch = cardWidth / CALIBRATION.character.grid.cardWidthPitchRatio;
  const left = Math.round((width - (pitch * 5 + cardWidth)) / 2);
  for (const top of rows) {
    for (let column = 0; column < 6; column += 1) {
      const x0 = Math.round(left + column * pitch);
      const x1 = Math.min(width, x0 + cardWidth);
      const y0 = Math.max(0, top);
      const y1 = Math.min(height, top + cardHeight);
      for (let y = y0; y < y1; y += 1) {
        for (let x = Math.max(0, x0); x < x1; x += 1) {
          const stripe = ((x - x0) + (y - top)) % 29 < 3;
          data[y * width + x] = stripe ? 185 : 145;
        }
      }
    }
  }
  return { width, height, data, channels: 1 };
}

function decodable(file: string): string {
  if (!/\.(heic|heif)$/i.test(file)) return file;
  mkdirSync(HEIC_CACHE, { recursive: true });
  const output = path.join(HEIC_CACHE, path.basename(file).replace(/\.[^.]+$/, '') + '.png');
  if (!existsSync(output)) execFileSync('sips', ['-s', 'format', 'png', file, '--out', output], { stdio: 'ignore' });
  return output;
}

async function boundedRaster(file: string): Promise<RecognitionRaster> {
  const source = decodable(file);
  const metadata = await sharp(source).metadata();
  const sourceWidth = metadata.width ?? 0;
  const sourceHeight = metadata.height ?? 0;
  const scale = Math.min(1, Math.sqrt((MAX_WORKING_PIXELS - 1) / (sourceWidth * sourceHeight)));
  const width = Math.max(1, Math.floor(sourceWidth * scale));
  const height = Math.max(1, Math.floor(sourceHeight * scale));
  const { data, info } = await sharp(source)
    .resize({ width, height, fit: 'fill' })
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, data, channels: 1 };
}

function ok(result: ReturnType<typeof detectCards>): CardFrame[] {
  assert.equal(result.status, 'ok');
  return result.frames;
}

function pixelFrame(frame: CardFrame, raster: RecognitionRaster) {
  return {
    x: frame.frame.x * raster.width,
    y: frame.frame.y * raster.height,
    w: frame.frame.w * raster.width,
    h: frame.frame.h * raster.height,
  };
}

test('CardFrame public seam contains only sourceIndex/frame', () => {
  const frames = ok(detectCards(raster(900, 500, [80, 325], 100, 220), { sourceIndex: 9 }));
  assert.ok(frames.length > 0);
  assert.deepEqual(Object.keys(frames[0]!).sort(), ['frame', 'sourceIndex']);
  assert.deepEqual(Object.keys(frames[0]!.frame).sort(), ['h', 'w', 'x', 'y']);
});

test('structure grid does not consume OCR and preserves a clipped full-frame origin', () => {
  const input = raster(900, 500, [-40, 202], 100, 220);
  const frames = ok(detectCards(input));
  assert.equal(frames.length, 12);
  const first = pixelFrame(frames[0]!, input);
  const second = pixelFrame(frames[6]!, input);
  assert.ok(first.y < 0, 'top residual row keeps the inferred full-frame origin');
  assert.ok(second.y > first.y);
});

test('pixel budget short-circuits before raster access', () => {
  const result = detectCards({
    width: MAX_WORKING_PIXELS + 1,
    height: 1,
    data: { get length() { throw new Error('data must not be scanned'); } } as unknown as ArrayLike<number>,
    channels: 1,
  });
  assert.deepEqual(result, {
    status: 'over-budget',
    frames: [],
    budget: 'pixels',
    actual: MAX_WORKING_PIXELS + 1,
    limit: MAX_WORKING_PIXELS,
  });
});

test('candidate budget returns no partial frames above 48', () => {
  const result = detectCards(raster(800, 700, Array.from({ length: 9 }, (_, index) => 8 + index * 76), 70, 60));
  assert.equal(result.status, 'over-budget');
  if (result.status === 'over-budget') {
    assert.equal(result.budget, 'candidates');
    assert.equal(result.actual, 9 * 6);
    assert.equal(result.limit, MAX_CANDIDATES);
    assert.deepEqual(result.frames, []);
  }
});

test('hard budgets include exact boundaries and support gray/RGB/RGBA rasters', () => {
  const exactPixels = 600_000;
  const exact = detectCards({ width: 750, height: 800, data: new Uint8Array(exactPixels), channels: 1 });
  assert.equal(exact.status, 'ok');
  const over = detectCards({
    width: exactPixels + 1,
    height: 1,
    data: { get length() { throw new Error('over-budget input must not be read'); } } as unknown as ArrayLike<number>,
    channels: 1,
  });
  assert.equal(over.status, 'over-budget');
  if (over.status === 'over-budget') {
    assert.equal(over.budget, 'pixels');
    assert.equal(over.actual, exactPixels + 1);
    assert.equal(over.limit, exactPixels);
  }
  for (const channels of [1, 3, 4] as const) {
    const data = new Uint8Array(120 * 120 * channels);
    for (let pixel = 0; pixel < 120 * 120; pixel += 1) {
      data[pixel * channels] = pixel % 251;
      if (channels > 1) data[pixel * channels + 1] = 30;
      if (channels > 2) data[pixel * channels + 2] = 30;
      if (channels === 4) data[pixel * channels + 3] = 255;
    }
    const result = detectCards({ width: 120, height: 120, data, channels });
    assert.equal(result.status, 'ok');
  }
  const exactly48 = detectCards(raster(800, 700, Array.from({ length: 8 }, (_, index) => 8 + index * 76), 70, 60));
  assert.equal(exactly48.status, 'ok');
  if (exactly48.status === 'ok') assert.equal(exactly48.frames.length, MAX_CANDIDATES);
});

test('uniform and malformed rasters produce an empty ok result', () => {
  assert.deepEqual(detectCards({ width: 300, height: 200, data: new Uint8Array(300 * 200), channels: 1 }), {
    status: 'ok',
    frames: [],
  });
  assert.deepEqual(detectCards({ width: 0, height: 200, data: new Uint8Array(), channels: 1 }), {
    status: 'ok',
    frames: [],
  });
  assert.deepEqual(detectCards({ width: 300, height: 200, data: new Uint8Array(3), channels: 1 }), {
    status: 'ok',
    frames: [],
  });
});

test('all EN/TW/JP/KR real rasters: independent visible-card count gate', async (t) => {
  type Manifest = { columns: number; samples: Array<{ file: string; visibleRows: number; expectedCandidates: number }> };
  const manifest = JSON.parse(readFileSync(path.join(ROOT, 'tests/fixtures/production-grid-manifest.json'), 'utf8')) as Manifest;
  assert.equal(manifest.columns, 6);
  const present = manifest.samples.filter((sample) =>
    existsSync(path.join(ROOT, 'docs/demo_photo/char', sample.file)),
  );
  const available = HAS_SIPS
    ? present
    : present.filter((sample) => !/\.(heic|heif)$/i.test(sample.file));
  if (!HAS_SIPS && available.length < present.length) {
    t.diagnostic(`skipped ${present.length - available.length} HEIC sample(s): sips unavailable on ${process.platform}`);
  }
  if (available.length === 0) {
    t.skip('local decodable demo_photo fixtures not present');
    return;
  }
  let truth = 0;
  let predicted = 0;
  for (const sample of available) {
    const file = path.join(ROOT, 'docs/demo_photo/char', sample.file);
    const input = await boundedRaster(file);
    const frames = ok(detectCards(input, { sourceIndex: 3 }));
    const expected = sample.expectedCandidates;
    truth += expected;
    predicted += frames.length;
    assert.equal(frames.length, expected, sample.file + ' visible-card count mismatch; frame-level TP/FP/FN requires coordinate truth');
    assert.ok(frames.every((frame) => frame.sourceIndex === 3));
    assert.ok(frames.every((frame) => frame.frame.w > 0 && frame.frame.h > 0));
  }
  if (available.length === manifest.samples.length) {
    assert.equal(truth, 468);
    assert.equal(predicted, 468);
  }
  assert.equal(truth, predicted, 'all visible-card count totals agree');
});

test('predicted ROI geometry stays inside its own card and away from neighbors', async (t) => {
  const sampleFile = path.join(ROOT, 'docs/demo_photo/char/en/IMG_3839.png');
  if (!existsSync(sampleFile)) {
    t.skip('local demo_photo fixture not present');
    return;
  }
  const input = await boundedRaster(sampleFile);
  const frames = ok(detectCards(input));
  const cardPixels = frames.map((frame) => pixelFrame(frame, input));
  for (let row = 0; row < cardPixels.length / 6; row += 1) {
    const current = cardPixels.slice(row * 6, row * 6 + 6);
    for (let column = 0; column < current.length - 1; column += 1) {
      assert.ok(current[column]!.x + current[column]!.w <= current[column + 1]!.x + 1e-6);
      const right = current[column]!.x + current[column]!.w * 0.88;
      assert.ok(right <= current[column + 1]!.x, 'character ROI must not touch the neighboring card');
    }
  }
});

// Keep the calibration object visible to this test module so a future test cannot
// accidentally replace the six-column contract with an OCR-specific constant.
assert.equal(CALIBRATION.character.grid.columns, 6);
