import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import sharp from "sharp";
import { buildExportLinks } from "../src/codecs/exportLinks";
import { decodeFleetShareToken } from "../src/codecs/fleetCodec";
import { decodeRosterShareCode } from "../src/codecs/rosterCodec";
import { createLevelOcrSession, parseAmplificationFromRaw, parseLevelFromRaw } from "../src/recognition/levelOcr";
import {
  mergeRecognizedCharacter,
  mergeRecognizedPsychube,
  recognizeRasterBatch,
  type RecognitionResources,
  type RecognizedCharacterItem,
  type RecognizedPsychubeItem,
} from "../src/recognition/recognizeBatch";
import {
  buildInsightMaskTemplate,
  parsePortraitPack,
  parsePsychubePack,
  sampleBilinearRGBA,
  type PortraitPackMeta,
  type PsychubePackMeta,
  type RgbaRaster,
} from "../src/recognition/visualPack";

async function loadPngRaster(filePath: string): Promise<RgbaRaster> {
  const { data, info } = await sharp(filePath).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { width: info.width, height: info.height, data: new Uint8Array(data) };
}

async function loadNodeResources(): Promise<RecognitionResources> {
  const recDir = path.resolve("public/recognition");
  const portraitMeta = JSON.parse(fs.readFileSync(path.join(recDir, "portraits.json"), "utf8")) as PortraitPackMeta;
  const portraitBin = new Uint8Array(fs.readFileSync(path.join(recDir, "portraits.bin")));
  const psyMeta = JSON.parse(fs.readFileSync(path.join(recDir, "psychubes.json"), "utf8")) as PsychubePackMeta;
  const psyBin = new Uint8Array(fs.readFileSync(path.join(recDir, "psychubes.bin")));

  const insightMasks = await Promise.all(
    ([1, 2, 3] as const).map(async (level) => {
      const raster = await loadPngRaster(path.join(recDir, "insight", `insight-${level}.png`));
      return buildInsightMaskTemplate(level, raster);
    }),
  );

  const modelBytes = new Uint8Array(
    fs.readFileSync(path.join(recDir, "level-ocr/en_PP-OCRv4_rec_mobile.onnx")),
  );
  const dictText = fs.readFileSync(path.join(recDir, "level-ocr/en_dict.txt"), "utf8");
  const levelOcr = await createLevelOcrSession(modelBytes, dictText);

  return {
    portraits: parsePortraitPack(portraitMeta, portraitBin),
    psychubes: parsePsychubePack(psyMeta, psyBin),
    insightMasks,
    levelOcr,
  };
}

test("parseLevelFromRaw & parseAmplificationFromRaw handle noisy OCR strings", () => {
  assert.equal(parseLevelFromRaw("LV.60"), 60);
  assert.equal(parseLevelFromRaw("7LV.607"), 60);
  assert.equal(parseLevelFromRaw("w.30"), 30);
  assert.equal(parseLevelFromRaw(".I"), 1);
  assert.equal(parseLevelFromRaw("w.l"), 1);
  assert.equal(parseLevelFromRaw("5.50"), 50);
  assert.equal(parseLevelFromRaw("50R"), 50);
  assert.equal(parseLevelFromRaw("v.44"), 44);
  assert.equal(parseLevelFromRaw("99"), null);

  assert.equal(parseAmplificationFromRaw("1"), 1);
  assert.equal(parseAmplificationFromRaw("5"), 5);
  assert.equal(parseAmplificationFromRaw("I"), 1);
  assert.equal(parseAmplificationFromRaw("S"), 5);
  assert.equal(parseAmplificationFromRaw("9"), null);
});

test("sampleBilinearRGBA clamps negative and out-of-bounds coordinates safely", () => {
  // 2x2 RGBA image with contrasting top-left (10,20,30) and bottom-right (240,250,255)
  const img: RgbaRaster = {
    width: 2,
    height: 2,
    data: new Uint8Array([
      10, 20, 30, 255, 200, 210, 220, 255,
      40, 50, 60, 255, 240, 250, 255, 255,
    ]),
  };
  assert.deepEqual(sampleBilinearRGBA(img, -5.5, -3.2), [10, 20, 30]);
  assert.deepEqual(sampleBilinearRGBA(img, 10.7, 9.1), [240, 250, 255]);
});

test("mergeRecognizedCharacter preserves resolved variant and manual edits over ambiguous/lower-confidence matches", () => {
  const resolved: RecognizedCharacterItem = {
    id: "3105",
    insight: 3,
    level: 60,
    portray: 3,
    variant: "310504",
    needsReview: false,
    reviewReasons: [],
    confidence: { character: 0.9, variant: 0.85, level: 0.95, insight: 0.9, portray: 0.9 },
    portraitCandidates: [],
    evidenceCropUrl: null,
    sourceFiles: ["a.png"],
  };
  const ambiguousIncoming: RecognizedCharacterItem = {
    id: "3105",
    insight: 3,
    level: 60,
    portray: 3,
    variant: null,
    needsReview: true,
    reviewReasons: ["variant"],
    confidence: { character: 0.95, variant: 0, level: 0.9, insight: 0.8, portray: 0.8 },
    portraitCandidates: [],
    evidenceCropUrl: null,
    sourceFiles: ["b.png"],
  };

  const merged = mergeRecognizedCharacter(resolved, ambiguousIncoming);
  assert.equal(merged.variant, "310504");
  assert.equal(merged.confidence.variant, 0.85);
  assert.equal(merged.needsReview, false);

  const unresolvedBoth = mergeRecognizedCharacter(
    { ...ambiguousIncoming, sourceFiles: ["a.png"] },
    { ...ambiguousIncoming, sourceFiles: ["b.png"] },
  );
  assert.equal(unresolvedBoth.variant, null);
  assert.ok(unresolvedBoth.reviewReasons.includes("variant"));
  assert.equal(unresolvedBoth.needsReview, true);

  const confirmedDefault: RecognizedCharacterItem = {
    ...resolved,
    variant: null,
    confidence: { ...resolved.confidence, variant: 1 },
    sourceFiles: ["c.png"],
  };
  const mergedDefault = mergeRecognizedCharacter(resolved, confirmedDefault);
  assert.equal(mergedDefault.variant, null);
  assert.equal(mergedDefault.confidence.variant, 1);
  assert.equal(mergedDefault.needsReview, false);
  assert.deepEqual(mergedDefault.reviewReasons, []);

  const resolvedFromAmbiguous = mergeRecognizedCharacter(unresolvedBoth, confirmedDefault);
  assert.equal(resolvedFromAmbiguous.variant, null);
  assert.equal(resolvedFromAmbiguous.confidence.variant, 1);
  assert.equal(resolvedFromAmbiguous.needsReview, false);
  assert.deepEqual(resolvedFromAmbiguous.reviewReasons, []);
});

test("mergeRecognizedPsychube clears stale review reason on higher-confidence match and prefers higher amp", () => {
  const lowConf: RecognizedPsychubeItem = {
    psychubeId: "1565",
    amplification: 1,
    needsReview: true,
    reviewReasons: ["amplification"],
    confidence: { psychube: 0.8, amplification: 0.3 },
    candidates: [],
    evidenceCropUrl: null,
    sourceFiles: ["a.png"],
  };
  const highConfAmp1: RecognizedPsychubeItem = {
    psychubeId: "1565",
    amplification: 1,
    needsReview: false,
    reviewReasons: [],
    confidence: { psychube: 0.95, amplification: 0.92 },
    candidates: [],
    evidenceCropUrl: null,
    sourceFiles: ["b.png"],
  };
  const mergedClean = mergeRecognizedPsychube(lowConf, highConfAmp1);
  assert.equal(mergedClean.amplification, 1);
  assert.equal(mergedClean.confidence.amplification, 0.92);
  assert.equal(mergedClean.needsReview, false);
  assert.deepEqual(mergedClean.reviewReasons, []);

  const highAmp: RecognizedPsychubeItem = {
    psychubeId: "1565",
    amplification: 5,
    needsReview: false,
    reviewReasons: [],
    confidence: { psychube: 0.85, amplification: 0.88 },
    candidates: [],
    evidenceCropUrl: null,
    sourceFiles: ["c.png"],
  };
  const mergedHigher = mergeRecognizedPsychube(mergedClean, highAmp);
  assert.equal(mergedHigher.amplification, 5);
  assert.equal(mergedHigher.needsReview, false);
});

test("End-to-end psychube recognition (full + 16:9 crop) & Fleet share URL round-trip", async () => {
  const resources = await loadNodeResources();
  try {
    const fullPsyRes = await recognizeRasterBatch(
      [{ fileName: "IMG_6690.png", raster: await loadPngRaster("tests/fixtures/psychube/IMG_6690.png") }],
      resources,
    );
    assert.equal(fullPsyRes.fileSummaries[0]?.pageKind, "psychubes");
    assert.equal(fullPsyRes.characters.length, 0);
    assert.ok(fullPsyRes.psychubes.length >= 16, `Expected >=16 psychubes, got ${fullPsyRes.psychubes.length}`);
    const psyById = new Map(fullPsyRes.psychubes.map((p) => [p.psychubeId, p]));
    assert.equal(psyById.get("1565")?.amplification, 1);
    assert.equal(psyById.get("1560")?.amplification, 5);
    assert.equal(psyById.get("1540")?.amplification, 1);

    const confirmedPsy = fullPsyRes.psychubes.map((p) => ({
      psychubeId: p.psychubeId,
      amplification: p.amplification,
    }));
    const links = buildExportLinks([], confirmedPsy);
    assert.equal(links.rosterUrl, null);
    assert.ok(links.fleetUrl);
    const fleetDecoded = decodeFleetShareToken(links.fleetUrl.split("#p=")[1]!);
    assert.ok(fleetDecoded);
    assert.equal(Object.keys(fleetDecoded.psychubes).length, confirmedPsy.length);

    // Cropped / PC-style psychube screenshot (without wide mobile sidebar) must STILL classify as psychubes
    const psyMeta = await sharp("tests/fixtures/psychube/IMG_6690.png").metadata();
    const cropLeft = Math.round(psyMeta.width! * 0.16);
    const croppedPsyBuf = await sharp("tests/fixtures/psychube/IMG_6690.png")
      .extract({ left: cropLeft, top: 0, width: psyMeta.width! - cropLeft, height: psyMeta.height! })
      .resize(1920, 1080, { fit: "fill" })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    const croppedPsyRes = await recognizeRasterBatch(
      [{ fileName: "pc-psychubes.png", raster: { width: croppedPsyBuf.info.width, height: croppedPsyBuf.info.height, data: new Uint8Array(croppedPsyBuf.data) } }],
      resources,
    );
    assert.equal(croppedPsyRes.fileSummaries[0]?.pageKind, "psychubes", "16:9 cropped psychube page must classify as psychubes");
    assert.equal(croppedPsyRes.characters.length, 0, "psychube page must not emit character results");
    assert.equal(croppedPsyRes.pendingCharacters.length, 0, "psychube page must not emit pending character garbage");
    assert.ok(croppedPsyRes.psychubes.length >= 15, `Expected >=15 psychubes from 16:9 PC psychube page, got ${croppedPsyRes.psychubes.length}`);
  } finally {
    await resources.levelOcr.dispose();
  }
});

test("End-to-end mixed batch across all 5 languages + Psychubes + Share URL round-trip", async (t) => {
  const files = [
    "docs/demo_photo/char/en/IMG_3839.png",
    "docs/demo_photo/char/pc_cn/image.png",
    "docs/demo_photo/char/pad_tw/IMG_6679.JPG",
    "docs/demo_photo/char/jp/IMG_8752.PNG",
    "docs/demo_photo/char/kr/IMG_2694.png",
    "tests/fixtures/psychube/IMG_6690.png",
  ];
  const padEdgeFiles = [
    "docs/demo_photo/char/pad_tw/IMG_6680.JPG",
    "docs/demo_photo/char/pad_tw/IMG_6683.JPG",
  ];
  if (![...files, ...padEdgeFiles].every((f) => fs.existsSync(f))) {
    t.skip("local third-party demo_photo fixtures not present");
    return;
  }

  const resources = await loadNodeResources();
  try {
    const inputs = await Promise.all(
      files.map(async (f) => ({ fileName: path.basename(f), raster: await loadPngRaster(f) })),
    );

    const res = await recognizeRasterBatch(inputs, resources);

    // 1. Page classification must get all 5 character pages and 1 psychube page right
    assert.deepEqual(
      res.fileSummaries.map((s) => s.pageKind),
      ["characters", "characters", "characters", "characters", "characters", "psychubes"],
    );

    // 2. High accuracy across all 5 languages (deduplicated unique characters)
    const byId = new Map(res.characters.map((c) => [c.id, c]));
    assert.equal(byId.get("3087")?.level, 30);
    assert.equal(byId.get("3072")?.portray, 2);
    assert.equal(byId.get("3062")?.insight, 3);
    assert.equal(byId.get("3062")?.level, 60);
    assert.equal(byId.get("3062")?.portray, 3);
    assert.equal(byId.get("3079")?.variant, "307905");
    assert.equal(byId.get("3079")?.portray, 2);
    assert.equal(byId.get("3105")?.level, 60);
    assert.equal(byId.get("3105")?.portray, 3);
    assert.equal(byId.get("3123")?.level, 60);
    assert.equal(byId.get("3123")?.portray, 1);
    assert.equal(byId.get("3094")?.insight, 0);
    assert.equal(byId.get("3094")?.level, 1);
    assert.equal(byId.get("3023")?.insight, 2);
    assert.equal(byId.get("3023")?.level, 50);
    assert.equal(byId.get("3023")?.portray, 5);
    assert.equal(byId.get("3091")?.insight, 3);
    assert.equal(byId.get("3091")?.level, 60);
    assert.equal(byId.get("3091")?.portray, 5);
    assert.ok(byId.has("3088"));
    assert.ok(byId.has("3128"));
    assert.ok(byId.has("3109"));

    // 3. Psychubes: >= 16 resolved out of 18
    assert.ok(res.psychubes.length >= 16, `Expected >=16 psychubes, got ${res.psychubes.length}`);

    // 4. Export links round-trip cleanly with 100% ID preservation
    const confirmedChars = res.characters.map((c) => ({
      id: c.id,
      insight: c.insight,
      level: c.level,
      portray: c.portray,
      variant: c.variant,
    }));
    const confirmedPsy = res.psychubes.map((p) => ({
      psychubeId: p.psychubeId,
      amplification: p.amplification,
    }));
    const links = buildExportLinks(confirmedChars, confirmedPsy);
    assert.ok(links.rosterUrl && links.fleetUrl);

    const rosterDecoded = decodeRosterShareCode(links.rosterUrl.split("#b=")[1]!);
    assert.ok(rosterDecoded);
    assert.equal(Object.keys(rosterDecoded.characters).length, confirmedChars.length);

    const fleetDecoded = decodeFleetShareToken(links.fleetUrl.split("#p=")[1]!);
    assert.ok(fleetDecoded);
    assert.equal(Object.keys(fleetDecoded.characters).length, confirmedChars.length);
    assert.equal(Object.keys(fleetDecoded.psychubes).length, confirmedPsy.length);

    console.log(
      `End-to-end 6-image mixed batch: ${res.characters.length} unique chars, ${res.pendingCharacters.length} pending chars, ` +
      `${res.psychubes.length} psychubes, ${res.pendingPsychubes.length} pending psychubes in ${res.totalElapsedMs}ms`,
    );

    // 5. Scrolled top-clipped & sparse trailing-row character pages must stay characters, skip empty slots, and resolve Door (3059)
    const padEdgeInputs = await Promise.all(
      padEdgeFiles.map(async (f) => ({ fileName: path.basename(f), raster: await loadPngRaster(f) })),
    );
    const padEdgeRes = await recognizeRasterBatch(padEdgeInputs, resources);
    assert.deepEqual(
      padEdgeRes.fileSummaries.map((s) => s.pageKind),
      ["characters", "characters"],
      "scrolled and sparse character pages must classify as characters",
    );
    assert.equal(padEdgeRes.psychubes.length, 0, "character pages must not emit false psychubes");
    assert.equal(padEdgeRes.pendingCharacters.length, 0, "empty trailing slots and top-clipped fragments must not spam pending");
    const padEdgeById = new Map(padEdgeRes.characters.map((c) => [c.id, c]));
    assert.ok(padEdgeById.has("3059"), "Door (3059) on sparse bottom row must resolve");
    assert.ok(padEdgeById.has("3012"), "The Fool (3012) on sparse bottom row must resolve");
    assert.ok(padEdgeById.has("3105"), "Flutterpage (3105) on scrolled row must resolve");
  } finally {
    await resources.levelOcr.dispose();
  }
});
