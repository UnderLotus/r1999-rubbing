import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import type { RecognitionCharacter } from "../src/types/recognition-catalog";
import { readGeneratedArray, REPO_ROOT } from "./helpers/recognition-catalog-build";

const characters = readGeneratedArray<RecognitionCharacter>(
  path.join(REPO_ROOT, "src/data/recognition-catalog.ts"),
);

/** golden 樣本：紙信圈兒（Base ID 3105）——五國語系名稱、Roster ID、洞悉上限、皮膚候選。 */
test("recognition-catalog golden: 紙信圈兒（3105）", () => {
  const entry = characters.find((item) => item.id === "3105");
  assert.ok(entry, "字典缺少 3105");
  assert.equal(entry.rosterId, "310501");
  assert.equal(entry.defaultVariant, "310501");
  assert.equal(entry.maxInsight, 3);
  assert.equal(entry.rarity, 5);
  assert.equal(entry.released, true);
  assert.deepEqual(
    [...entry.names].sort(),
    [
      "Flutterpage",
      "パタパタペーパー",
      "플러터 페이지",
      "纸信圈儿",
      "紙信圈兒",
    ].sort(),
  );
  assert.ok(entry.variants.includes("310501"), "須含初始皮膚");
  assert.ok(
    entry.variants.some((variant) => variant !== entry.defaultVariant),
    "須含非預設皮膚",
  );
  assert.ok(entry.variants.includes("310502"), "須含洞悉 variant");
  assert.ok(entry.variants.includes("310503"), "須含非預設 skin");
});
