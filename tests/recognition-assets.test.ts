import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import sharp from "sharp";
import type { RecognitionCharacter } from "../src/types/recognition-catalog";
import {
  parsePortraitPack,
  parsePsychubePack,
  type PortraitPackMeta,
  type PsychubePackMeta,
} from "../src/recognition/visualPack";
import {
  generateInsightMasks,
  INSIGHT_MASK_LEVELS,
  readMaskPixels,
  verifyAssetCoverage,
  verifyCharacterAssetSizes,
} from "../scripts/build-recognition-catalog";
import { readGeneratedArray, REPO_ROOT } from "./helpers/recognition-catalog-build";

const PUBLIC_DIR = path.join(REPO_ROOT, "public");
const characters = readGeneratedArray<RecognitionCharacter>(
  path.join(REPO_ROOT, "src/data/recognition-catalog.ts"),
);
const psychubeIds = readGeneratedArray<string>(
  path.join(REPO_ROOT, "src/data/recognition-psychubes.ts"),
);

test("recognition-assets: 素材完整覆蓋字典（角色頭像、心相小圖）", () => {
  assert.doesNotThrow(() =>
    verifyAssetCoverage(PUBLIC_DIR, { characters, psychubeIds }),
  );
  const characterAssets = readdirSync(path.join(PUBLIC_DIR, "assets/characters")).filter(
    (file) => file.endsWith(".webp"),
  );
  const psychubeAssets = readdirSync(path.join(PUBLIC_DIR, "assets/psychubes")).filter(
    (file) => file.endsWith(".webp"),
  );
  assert.ok(
    characterAssets.length >=
      characters.reduce((total, entry) => total + entry.variants.length, 0),
  );
  assert.equal(psychubeAssets.length, psychubeIds.length);
});

test("recognition-assets: 角色頭像為方圖且尺寸介於 136×136 至 144×144", async () => {
  const offStandard = await verifyCharacterAssetSizes(PUBLIC_DIR);
  assert.ok(Array.isArray(offStandard));
});

/** 心相小圖沿用上游尺寸（276×228，非正方），驗證尺寸一致性。 */
test("recognition-assets: 心相小圖沿用上游尺寸且尺寸一致", async () => {
  const files = readdirSync(path.join(PUBLIC_DIR, "assets/psychubes")).filter((file) =>
    file.endsWith(".webp"),
  );
  const sizes = new Set<string>();
  for (const file of files) {
    const meta = await sharp(path.join(PUBLIC_DIR, "assets/psychubes", file)).metadata();
    assert.ok(meta.width && meta.height, file);
    sizes.add(meta.width + "x" + meta.height);
  }
  assert.equal(sizes.size, 1, "心相小圖尺寸不一致：" + [...sizes].join(","));
});

async function assertValidInsightMasks(rootDir: string): Promise<void> {
  const inkCounts: number[] = [];
  for (const level of INSIGHT_MASK_LEVELS) {
    const file = path.join(rootDir, "recognition/insight/insight-" + level + ".png");
    const { pixels, width, height } = await readMaskPixels(file);
    assert.equal(width, 76, file);
    assert.equal(height, 64, file);
    for (const value of pixels)
      assert.ok(value === 0 || value === 255, "非二值像素 " + value + " in " + file);
    const ink = [...pixels].filter((value) => value === 255).length;
    assert.ok(ink > 0, "Mask 無線條像素：" + file);
    inkCounts.push(ink);
  }
  for (let index = 1; index < inkCounts.length; index += 1)
    assert.ok(
      inkCounts[index]! > inkCounts[index - 1]!,
      "洞悉等級越高線條應越多：" + inkCounts.join(","),
    );
}

test("recognition-assets: 洞悉 Mask 為二值化 PNG 且線條量隨等級遞增", async () => {
  await assertValidInsightMasks(PUBLIC_DIR);
  const tempPublic = mkdtempSync(path.join(tmpdir(), "r1999-insight-masks-"));
  try {
    cpSync(path.join(PUBLIC_DIR, "assets/ui"), path.join(tempPublic, "assets/ui"), {
      recursive: true,
    });
    await generateInsightMasks(tempPublic);
    await assertValidInsightMasks(tempPublic);
  } finally {
    rmSync(tempPublic, { recursive: true, force: true });
  }
});

test("recognition-assets: 視覺指紋包（portraits / psychubes）完整覆蓋字典且二進位長度相符", () => {
  const recDir = path.join(PUBLIC_DIR, "recognition");

  const portraitMeta = JSON.parse(
    readFileSync(path.join(recDir, "portraits.json"), "utf8"),
  ) as PortraitPackMeta;
  const portraitBin = new Uint8Array(readFileSync(path.join(recDir, "portraits.bin")));
  const portraitPixelCount = portraitMeta.width * portraitMeta.height;
  const portraitRecordBytes = portraitPixelCount * 3 + Math.ceil(portraitPixelCount / 8);
  assert.equal(portraitBin.byteLength, portraitMeta.entries.length * portraitRecordBytes);
  const portraitPack = parsePortraitPack(portraitMeta, portraitBin);
  const portraitVariantIds = new Set(portraitPack.templates.map((entry) => entry.variantId));
  for (const character of characters) {
    for (const variantId of character.variants) {
      assert.ok(portraitVariantIds.has(variantId), `portraits 指紋包缺少 variant ${variantId}`);
    }
  }

  const psyMeta = JSON.parse(
    readFileSync(path.join(recDir, "psychubes.json"), "utf8"),
  ) as PsychubePackMeta;
  const psyBin = new Uint8Array(readFileSync(path.join(recDir, "psychubes.bin")));
  const psyPixelCount = psyMeta.width * psyMeta.height;
  const psyRecordBytes = psyPixelCount * 3 + Math.ceil(psyPixelCount / 8);
  assert.equal(psyBin.byteLength, psyMeta.entries.length * psyRecordBytes);
  const psyPack = parsePsychubePack(psyMeta, psyBin);
  const psyPackIds = new Set(psyPack.templates.map((entry) => entry.id));
  for (const id of psychubeIds) {
    assert.ok(psyPackIds.has(id), `psychubes 指紋包缺少 id ${id}`);
  }
});
