import assert from "node:assert/strict";
import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { RecognitionCharacter } from "../src/types/recognition-catalog";
import {
  createRepoTreeCopy,
  readGeneratedArray,
  REPO_ROOT,
  runCatalogBuild,
} from "./helpers/recognition-catalog-build";

const CATALOG_FILE = "src/data/recognition-catalog.ts";

/** clean-build：build 只依賴 repo 內檔案，不需 sibling repo。 */
test("recognition-catalog build: 無 sibling repo 環境下重建結果與提交版一致", () => {
  const tree = createRepoTreeCopy();
  try {
    const output = runCatalogBuild(tree);
    assert.match(output, /角色字典：/);
    assert.equal(
      readFileSync(path.join(tree, CATALOG_FILE), "utf-8"),
      readFileSync(path.join(REPO_ROOT, CATALOG_FILE), "utf-8"),
      "重建結果與提交版不一致",
    );
  } finally {
    rmSync(tree, { recursive: true, force: true });
  }
});

test("recognition-catalog build: 原始碼不引用 sibling repo 路徑", () => {
  const files: string[] = [];
  for (const entry of ["scripts", "src"]) walk(path.join(REPO_ROOT, entry), files);
  for (const file of files) {
    const text = readFileSync(file, "utf-8");
    for (const forbidden of ["r1999_team_list", "r1999_box_list", "/Users/"])
      assert.ok(!text.includes(forbidden), file + " 引用了 " + forbidden);
  }
});

/** 新增角色只需進入來源 JSON 並重建，無需改動演算法或程式碼。 */
test("recognition-catalog build: 新增角色 fixture 重建即出現", () => {
  const tree = createRepoTreeCopy();
  try {
    const snapshotFile = path.join(tree, "scripts/data/catalog-source.json");
    const snapshot = JSON.parse(readFileSync(snapshotFile, "utf-8")) as {
      characters: unknown[];
    };
    snapshot.characters.push({
      id: "9999",
      baseId: "9999",
      names: {
        "zh-CN": "測試新角色",
        "zh-TW": "測試新角色",
        "en-US": "Fixture Character",
        "ja-JP": "フィクスチャ",
        "ko-KR": "픽스처",
      },
      rarity: 5,
      maxInsight: 3,
      defaultVariant: "999901",
      glReleased: true,
      skins: [
        { id: "999901", type: "default" },
        { id: "999902", type: "skin", glPresent: true },
      ],
    });
    writeFileSync(snapshotFile, JSON.stringify(snapshot));
    runCatalogBuild(tree, ["--skip-public-assets"]);
    const characters = readGeneratedArray<RecognitionCharacter>(path.join(tree, CATALOG_FILE));
    const fixture = characters.find((entry) => entry.id === "9999");
    assert.ok(fixture, "重建後字典缺少新角色");
    assert.equal(fixture.rosterId, "999901");
    assert.deepEqual(fixture.names, [
      "測試新角色",
      "Fixture Character",
      "フィクスチャ",
      "픽스처",
    ]);
    assert.deepEqual(fixture.variants, ["999901", "999902"]);
    assert.equal(fixture.maxInsight, 3);
  } finally {
    rmSync(tree, { recursive: true, force: true });
  }
});

function walk(dir: string, files: string[]): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, files);
    else if (/\.(ts|tsx|mjs)$/.test(entry.name)) files.push(full);
  }
}
