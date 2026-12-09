import assert from "node:assert/strict";
import { test } from "node:test";
import { getUiText, UI_DICTS, type UiTextKey } from "../src/i18n/ui";
import { SCREENSHOT_LANGUAGES } from "../src/recognition/languages";

function extractPlaceholders(text: string): string[] {
  return [...text.matchAll(/\{([a-zA-Z0-9_]+)\}/g)].map((m) => m[1]!).sort();
}

test("i18n: all five UI languages define every key with matching placeholders", () => {
  const baseDict = UI_DICTS["zh-TW"];
  const keys = Object.keys(baseDict) as UiTextKey[];
  assert.ok(keys.length > 0);

  for (const { code } of SCREENSHOT_LANGUAGES) {
    const dict = UI_DICTS[code];
    assert.ok(dict, `missing UI dict for ${code}`);
    assert.deepEqual(
      Object.keys(dict).sort(),
      [...keys].sort(),
      `key mismatch for ${code}`,
    );
    for (const key of keys) {
      const value = dict[key];
      assert.equal(typeof value, "string", `${code}.${key}`);
      assert.ok(value.trim().length > 0, `empty translation: ${code}.${key}`);
      assert.deepEqual(
        extractPlaceholders(value),
        extractPlaceholders(baseDict[key]),
        `placeholder mismatch for ${code}.${key}`,
      );
    }
  }
});

test("i18n: getUiText interpolates parameters across all five languages", () => {
  assert.equal(getUiText("zh-TW", "startRecognition", { n: 3 }), "開始辨識（3）");
  assert.equal(getUiText("zh-CN", "startRecognition", { n: 3 }), "开始识别（3）");
  assert.equal(getUiText("en-US", "startRecognition", { n: 3 }), "Recognize (3)");
  assert.equal(getUiText("ja-JP", "startRecognition", { n: 3 }), "認識開始（3）");
  assert.equal(getUiText("ko-KR", "startRecognition", { n: 3 }), "인식 시작 (3)");

  assert.equal(
    getUiText("en-US", "pendingCharMeta", { insight: 3, level: 60, portray: 5 }),
    "I3 · LV. 60 · P5",
  );
  assert.equal(
    getUiText("ja-JP", "pendingCharMeta", { insight: 3, level: 60, portray: 5 }),
    "洞察3 · LV. 60 · P5",
  );
  assert.equal(
    getUiText("ko-KR", "pendingCharMeta", { insight: 3, level: 60, portray: 5 }),
    "통찰3 · LV. 60 · P5",
  );
});
