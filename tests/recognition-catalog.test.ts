import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { loadCatalogSource } from "../scripts/catalog-source";
import { effectivePsychubes, loadPsychubeImageInventory } from "../scripts/psychube-catalog";
import type { RecognitionCharacter } from "../src/types/recognition-catalog";
import { readGeneratedArray, REPO_ROOT } from "./helpers/recognition-catalog-build";

const characters = readGeneratedArray<RecognitionCharacter>(
  path.join(REPO_ROOT, "src/data/recognition-catalog.ts"),
);
const psychubeIds = readGeneratedArray<string>(
  path.join(REPO_ROOT, "src/data/recognition-psychubes.ts"),
);
const source = loadCatalogSource();

test("recognition-catalog: 每筆字典項欄位齊全且格式合法", () => {
  assert.ok(characters.length > 0, "字典不可為空");
  for (const entry of characters) {
    assert.match(entry.id, /^\d{4}$/, entry.id);
    assert.equal(entry.rosterId, entry.id + "01", entry.id);
    assert.equal(entry.defaultVariant, entry.rosterId, entry.id);
    assert.ok(entry.variants.includes(entry.defaultVariant), entry.id);
    assert.ok(entry.variants.length > 0, entry.id);
    for (const variant of entry.variants) assert.match(variant, /^\d{6}$/, entry.id);
    assert.equal(typeof entry.released, "boolean", entry.id);
    assert.ok(entry.rarity === null || typeof entry.rarity === "number", entry.id);
    assert.ok(entry.maxInsight === 2 || entry.maxInsight === 3, entry.id);
    assert.ok(entry.names.length > 0, entry.id);
  }
});

test("recognition-catalog: 五國語系名稱全數保留（等於來源五語系去重集合）", () => {
  for (const entry of characters) {
    const sourceEntry = source.characters.find((item) => item.baseId === entry.id);
    assert.ok(sourceEntry, "source 缺少角色 " + entry.id);
    const expected = new Set(
      Object.values(sourceEntry.names)
        .filter((name): name is string => typeof name === "string")
        .map((name) => name.trim())
        .filter(Boolean),
    );
    assert.deepEqual(new Set(entry.names), expected, entry.id);
  }
});

test("recognition-catalog: 角色與 variant ID 全表唯一，且變體集合與來源一致", () => {
  const ids = characters.map((entry) => entry.id);
  assert.equal(new Set(ids).size, ids.length, "Base ID 重複");
  const variants = characters.flatMap((entry) => entry.variants);
  assert.equal(new Set(variants).size, variants.length, "variant ID 重複");
  assert.equal(chars0WithoutSourceExtra(characters, source), 0);
});

function chars0WithoutSourceExtra(
  entries: RecognitionCharacter[],
  snapshot: ReturnType<typeof loadCatalogSource>,
): number {
  const sourceVariants = new Set(
    snapshot.characters.flatMap((entry) => entry.skins.map((skin) => skin.id)),
  );
  return entries
    .flatMap((entry) => entry.variants)
    .filter((variant) => !sourceVariants.has(variant)).length;
}

test("recognition-catalog: 心相清單與有效心相來源同源且唯一", () => {
  assert.ok(psychubeIds.length > 0, "心相清單不可為空");
  assert.equal(new Set(psychubeIds).size, psychubeIds.length, "心相 ID 重複");
  for (const id of psychubeIds) assert.match(id, /^\d{4}$/, id);
  const imageIds = new Set(Object.keys(loadPsychubeImageInventory().images));
  const expectedIds = effectivePsychubes(source.psychubes, imageIds).map((entry) => entry.id);
  assert.deepEqual(new Set(psychubeIds), new Set(expectedIds));
});
