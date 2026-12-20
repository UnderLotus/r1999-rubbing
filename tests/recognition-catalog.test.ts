import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { loadCatalogSource } from "../scripts/catalog-source";
import { effectivePsychubes, loadPsychubeImageInventory } from "../scripts/psychube-catalog";
import type { RecognitionCharacter } from "../src/types/recognition-catalog";
import {
  compareCharactersByFleetOrder,
  comparePsychubesByFleetOrder,
  orderedCharactersByFleetOrder,
  orderedPsychubesByFleetOrder,
} from "../src/utils/catalogHelpers";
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
    for (const variant of entry.variants) assert.match(variant, /^[1-9]\d*$/, entry.id);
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

test("catalogHelpers: 角色與心相排序沿用 Fleet（高星先、同星最新先）", () => {
  const highRarityChar = characters.find((c) => c.rarity === 5);
  const midRarityChar = characters.find((c) => c.rarity === 4);
  const lowRarityChar = characters.find((c) => c.rarity === 1);
  assert.ok(highRarityChar && midRarityChar && lowRarityChar);

  const sortedChars = [lowRarityChar.id, midRarityChar.id, highRarityChar.id].sort(
    compareCharactersByFleetOrder,
  );
  assert.deepEqual(sortedChars, [highRarityChar.id, midRarityChar.id, lowRarityChar.id]);

  // 確認排序後的全部角色皆嚴格遵循稀有度降序，且同星級新角色（releaseOrder 靠前）排前
  assert.equal(orderedCharactersByFleetOrder.length, characters.length);
  for (let i = 1; i < orderedCharactersByFleetOrder.length; i++) {
    const prev = orderedCharactersByFleetOrder[i - 1]!.rarity ?? -1;
    const curr = orderedCharactersByFleetOrder[i]!.rarity ?? -1;
    assert.ok(prev >= curr, `角色 ${orderedCharactersByFleetOrder[i]!.id} 稀有度順序異常`);
  }
  const sameRarityChars = orderedCharactersByFleetOrder.filter((c) => c.rarity === 5);
  assert.ok(sameRarityChars.length >= 2);
  const firstSix = sameRarityChars[0]!;
  const lastSix = sameRarityChars[sameRarityChars.length - 1]!;
  assert.deepEqual(
    [lastSix.id, firstSix.id].sort(compareCharactersByFleetOrder),
    [firstSix.id, lastSix.id],
  );

  // 確認心相遵循稀有度降序，且同星級新心相排前
  assert.ok(orderedPsychubesByFleetOrder.length > 0);
  for (let i = 1; i < orderedPsychubesByFleetOrder.length; i++) {
    const prev = orderedPsychubesByFleetOrder[i - 1]!.rarity ?? -1;
    const curr = orderedPsychubesByFleetOrder[i]!.rarity ?? -1;
    assert.ok(prev >= curr, `心相 ${orderedPsychubesByFleetOrder[i]!.id} 稀有度順序異常`);
  }
  const firstPsy = orderedPsychubesByFleetOrder[0]!;
  const lastPsy = orderedPsychubesByFleetOrder[orderedPsychubesByFleetOrder.length - 1]!;
  assert.deepEqual(
    [lastPsy.id, firstPsy.id].sort(comparePsychubesByFleetOrder),
    [firstPsy.id, lastPsy.id],
  );
});
