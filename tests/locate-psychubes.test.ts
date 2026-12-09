import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import sharp from 'sharp';
import geometry from '../src/recognition/geometry.json';
import { locatePsychubes } from '../src/recognition/locatePsychubes';
import type { GeometryCalibration } from '../src/recognition/contract';
import type { PsychubeCardFrame, PsychubeRaster } from '../src/recognition/locatePsychubes';

const ROOT = path.resolve(import.meta.dirname, '..');
const FIXTURE = path.join(ROOT, 'tests/fixtures/psychube/IMG_6690.png');
const PROVENANCE = path.join(ROOT, 'tests/fixtures/psychube/IMG_6690.provenance.json');

type PixelFrame = { row: number; col: number; x: number; y: number; w: number; h: number };
type FixtureProvenance = {
  source: string;
  derived: string;
  sourceSha256: string;
  derivedSha256: string;
  width: number;
  height: number;
  channels: number;
  frameGroundTruth: {
    positionTolerancePx: number;
    cardWidthPx: number;
    cardHeightPx: number;
    columnPitchPx: number;
    rowPitchPx: number;
    columns: number[];
    rowTops: number[];
    completeRows: number[];
  };
};

function sha256(file: string): string {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

async function readFixture(): Promise<{ raster: PsychubeRaster; provenance: FixtureProvenance }> {
  const provenance = JSON.parse(readFileSync(PROVENANCE, 'utf8')) as FixtureProvenance;
  assert.equal(sha256(FIXTURE), provenance.derivedSha256, 'derived fixture hash changed');
  assert.equal(sha256(path.join(ROOT, provenance.source)), provenance.sourceSha256, 'official source hash changed');
  const { data, info } = await sharp(FIXTURE).raw().toBuffer({ resolveWithObject: true });
  assert.equal(info.width, provenance.width);
  assert.equal(info.height, provenance.height);
  assert.equal(info.channels, provenance.channels);
  return {
    raster: {
      width: info.width,
      height: info.height,
      data,
      channels: info.channels === 1 ? 1 : info.channels === 4 ? 4 : 3,
    },
    provenance,
  };
}

function crop(raster: PsychubeRaster, x0: number, y0: number, width: number, height: number): PsychubeRaster {
  const channels = raster.channels ?? 1;
  const data = new Uint8Array(width * height * channels);
  for (let y = 0; y < height; y += 1) {
    const sourceOffset = ((y + y0) * raster.width + x0) * channels;
    data.set(
      raster.data instanceof Uint8Array
        ? raster.data.subarray(sourceOffset, sourceOffset + width * channels)
        : Uint8Array.from(Array.from(raster.data).slice(sourceOffset, sourceOffset + width * channels)),
      y * width * channels,
    );
  }
  return { width, height, data, channels };
}

function groundFrames(provenance: FixtureProvenance): PixelFrame[] {
  const ground = provenance.frameGroundTruth;
  return ground.completeRows.flatMap((row) => ground.columns.map((x, col) => ({
    row,
    col,
    x,
    y: ground.rowTops[row],
    w: ground.cardWidthPx,
    h: ground.cardHeightPx,
  })));
}

function actualPixels(frame: PsychubeCardFrame, raster: PsychubeRaster): PixelFrame {
  return {
    row: frame.row,
    col: frame.col,
    x: frame.frame.x * raster.width,
    y: frame.frame.y * raster.height,
    w: frame.frame.w * raster.width,
    h: frame.frame.h * raster.height,
  };
}

function assertFrameGeometry(
  actual: readonly PsychubeCardFrame[],
  expected: readonly PixelFrame[],
  raster: PsychubeRaster,
  tolerance: number,
  label: string,
): void {
  assert.equal(actual.length, expected.length, `${label}: frame count`);
  const actualPixelsSorted = actual.map((frame) => actualPixels(frame, raster)).sort((left, right) => left.y - right.y || left.x - right.x);
  const expectedSorted = [...expected].sort((left, right) => left.y - right.y || left.x - right.x);
  for (let index = 0; index < expectedSorted.length; index += 1) {
    const frame = expectedSorted[index];
    const found = actualPixelsSorted[index];
    assert.ok(found, `${label}: missing frame index ${index}`);
    assert.ok(Math.abs(found.x - frame.x) <= tolerance, `${label}: x index ${index}`);
    assert.ok(Math.abs(found.y - frame.y) <= tolerance, `${label}: y index ${index}`);
    assert.ok(Math.abs(found.w - frame.w) <= tolerance, `${label}: width index ${index}`);
    assert.ok(Math.abs(found.h - frame.h) <= tolerance, `${label}: height index ${index}`);
  }
}

function expectedInside(frames: readonly PixelFrame[], x: number, y: number, width: number, height: number): PixelFrame[] {
  return frames
    .filter((frame) => frame.x >= x && frame.y >= y && frame.x + frame.w <= x + width && frame.y + frame.h <= y + height)
    .map((frame) => ({ ...frame, x: frame.x - x, y: frame.y - y }));
}

test('locatePsychubes: committed official PNG fixture yields six columns across three complete rows', async () => {
  const { raster, provenance } = await readFixture();
  const expected = groundFrames(provenance);
  const actual = locatePsychubes(raster, { sourceIndex: 17 });
  assert.equal(actual.length, provenance.frameGroundTruth.completeRows.length * provenance.frameGroundTruth.columns.length);
  assert.ok(actual.every((frame) => frame.complete && frame.sourceIndex === 17));
  assertFrameGeometry(actual, expected, raster, provenance.frameGroundTruth.positionTolerancePx, 'official fixture');
  const firstRow = actual.filter((frame) => frame.row === 0).map((frame) => actualPixels(frame, raster));
  const widths = firstRow.map((frame) => frame.w);
  const pitches = firstRow.slice(1).map((frame, index) => frame.x - firstRow[index].x);
  assert.ok(Math.abs((widths[0] / pitches[0]) - geometry.psychube.grid.cardWidthPitchRatio) < 0.04);
  assert.ok(Math.abs((widths[0] / firstRow[0].h) - geometry.psychube.grid.cardAspectWidthHeight) < 0.04);
  assert.ok(firstRow.every((frame) => frame.y + frame.h <= raster.height));
});

test('locatePsychubes: reviewer composite crops derive expected frames from official geometry', async () => {
  const { raster, provenance } = await readFixture();
  const full = groundFrames(provenance);
  const probes = [
    { name: 'right-down', x: 1250, y: 490, width: 1372, height: 716, minimum: 3 },
    { name: 'left-upper', x: 0, y: 210, width: 1300, height: 996, minimum: 4 },
    { name: 'right-width-1300', x: 0, y: 0, width: 1300, height: raster.height, minimum: 0 },
    { name: 'phase-crop-1', x: 950, y: 490, width: 1400, height: 650, minimum: 4 },
    { name: 'phase-crop-2', x: 650, y: 470, width: 1600, height: 600, minimum: 4 },
    { name: 'phase-crop-3', x: 700, y: 250, width: 1500, height: 700, minimum: 8 },
    { name: 'complete-left-edge', x: 600, y: 0, width: 900, height: 650, minimum: 3 },
    { name: 'left-boundary-before', x: 639, y: 0, width: 900, height: 950, minimum: 9 },
    { name: 'left-boundary-exact', x: 640, y: 0, width: 900, height: 950, minimum: 9 },
  ];
  for (const probe of probes) {
    const cropX = Math.floor(probe.x);
    const cropY = Math.floor(probe.y);
    const cropWidth = Math.floor(probe.width);
    const cropHeight = Math.floor(probe.height);
    const expected = expectedInside(full, cropX, cropY, cropWidth, cropHeight);
    const actualRaster = crop(raster, cropX, cropY, cropWidth, cropHeight);
    const actual = locatePsychubes(actualRaster);
    assert.ok(expected.length >= probe.minimum, `${probe.name}: metadata expected minimum`);
    assertFrameGeometry(actual, expected, actualRaster, provenance.frameGroundTruth.positionTolerancePx, probe.name);
    if (probe.name === 'right-width-1300') {
      assert.ok(actual.every((frame) => Math.abs(actualPixels(frame, actualRaster).y - expected.find((item) => item.row === frame.row && item.col === frame.col)!.y) <= provenance.frameGroundTruth.positionTolerancePx));
    }
  }
});

test('locatePsychubes: crop grid preserves every metadata-derived complete frame position', async () => {
  const { raster, provenance } = await readFixture();
  const full = groundFrames(provenance);
  const xValues = [0, 600, 700, 930, 1250, 1500];
  const yValues = [0, 220, 460, 500];
  const sizes = [[900, 650], [1050, 550], [1100, 700], [1300, 600], [1300, 700], [1400, 650]] as const;
  const probes: Array<{ x: number; y: number; width: number; height: number }> = [];
  for (const x of xValues) {
    for (const y of yValues) {
      for (const [width, height] of sizes) {
        if (x + width <= raster.width && y + height <= raster.height) probes.push({ x, y, width, height });
      }
    }
  }
  let passed = 0;
  for (const probe of probes) {
    const expected = expectedInside(full, probe.x, probe.y, probe.width, probe.height);
    const actualRaster = crop(raster, probe.x, probe.y, probe.width, probe.height);
    assertFrameGeometry(locatePsychubes(actualRaster), expected, actualRaster, provenance.frameGroundTruth.positionTolerancePx, `grid ${probe.x},${probe.y},${probe.width},${probe.height}`);
    passed += 1;
  }
  assert.equal(passed, probes.length);
});

test('locatePsychubes: 1–20px cuts on every edge retain only frames fully inside crop', async () => {
  const { raster, provenance } = await readFixture();
  const full = groundFrames(provenance);
  const first = full[0];
  const last = full[full.length - 1];
  for (const delta of [1, 5, 10, 20]) {
    const probes = [
      { name: `top-${delta}`, x: 0, y: first.y + delta, width: raster.width, height: raster.height - first.y - delta },
      { name: `bottom-${delta}`, x: 0, y: 0, width: raster.width, height: last.y + last.h - delta },
      { name: `left-${delta}`, x: first.x + delta, y: 0, width: raster.width - first.x - delta, height: raster.height },
      { name: `right-${delta}`, x: 0, y: 0, width: last.x + last.w - delta, height: raster.height },
    ];
    for (const probe of probes) {
      const cropX = Math.floor(probe.x);
      const cropY = Math.floor(probe.y);
      const cropWidth = Math.floor(probe.width);
      const cropHeight = Math.floor(probe.height);
      const expected = expectedInside(full, cropX, cropY, cropWidth, cropHeight);
      const actualRaster = crop(raster, cropX, cropY, cropWidth, cropHeight);
      assertFrameGeometry(locatePsychubes(actualRaster), expected, actualRaster, provenance.frameGroundTruth.positionTolerancePx, probe.name);
    }
  }
});

test('locatePsychubes: custom calibration ignores rowsHint and remains adaptive', async () => {
  const { raster, provenance } = await readFixture();
  const custom = JSON.parse(JSON.stringify(geometry)) as GeometryCalibration & { psychube: { grid: { rowsHint?: number } } };
  custom.psychube.grid.rowsHint = 1;
  const actual = locatePsychubes(raster, { calibration: custom });
  assertFrameGeometry(actual, groundFrames(provenance), raster, provenance.frameGroundTruth.positionTolerancePx, 'custom calibration');
});

test('locatePsychubes: custom locator threshold changes the corresponding decision', async () => {
  const { raster } = await readFixture();
  const custom = JSON.parse(JSON.stringify(geometry)) as GeometryCalibration;
  const baseline = locatePsychubes(raster, { calibration: custom });
  custom.psychube.locator.columnRunMinLengthImageRatio = 0.20;
  const changed = locatePsychubes(raster, { calibration: custom });
  assert.notEqual(changed.length, baseline.length);
});

test('locatePsychubes: invalid dimensions and unsupported channel counts return no frames', () => {
  assert.deepEqual(locatePsychubes({ width: 0, height: 100, data: new Uint8Array() }), []);
  assert.deepEqual(locatePsychubes({ width: 20, height: 20, data: new Uint8Array(3) }), []);
  for (const channels of [2, 0, -1, 1.5]) {
    assert.deepEqual(locatePsychubes({ width: 2, height: 2, channels, data: new Uint8Array(16) } as unknown as PsychubeRaster), [], `channels=${channels}`);
  }
});
