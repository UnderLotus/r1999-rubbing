import assert from "node:assert/strict";
import { test } from "node:test";
import {
  detectScreenshotLanguage,
  FALLBACK_SCREENSHOT_LANGUAGE,
  SCREENSHOT_LANGUAGES,
} from "../src/recognition/languages";

test("languages: 涵蓋五國語系代碼與短標", () => {
  assert.deepEqual(
    SCREENSHOT_LANGUAGES.map((item) => [item.code, item.label]),
    [
      ["zh-CN", "CN"],
      ["zh-TW", "TW"],
      ["en-US", "EN"],
      ["ja-JP", "JP"],
      ["ko-KR", "KR"],
    ],
  );
});

test("languages: 瀏覽器語系對應支援語系，未支援者 fallback 英文", () => {
  assert.equal(detectScreenshotLanguage("zh-TW"), "zh-TW");
  assert.equal(detectScreenshotLanguage("zh-HK"), "zh-TW");
  assert.equal(detectScreenshotLanguage("zh-Hant-TW"), "zh-TW");
  assert.equal(detectScreenshotLanguage("zh-CN"), "zh-CN");
  assert.equal(detectScreenshotLanguage("zh-Hans"), "zh-CN");
  assert.equal(detectScreenshotLanguage("zh"), "zh-CN");
  assert.equal(detectScreenshotLanguage("en-US"), "en-US");
  assert.equal(detectScreenshotLanguage("en-GB"), "en-US");
  assert.equal(detectScreenshotLanguage("ja-JP"), "ja-JP");
  assert.equal(detectScreenshotLanguage("ja"), "ja-JP");
  assert.equal(detectScreenshotLanguage("ko-KR"), "ko-KR");
  assert.equal(detectScreenshotLanguage("fr-FR"), FALLBACK_SCREENSHOT_LANGUAGE);
  assert.equal(detectScreenshotLanguage(""), FALLBACK_SCREENSHOT_LANGUAGE);
});

test("languages: 預設 fallback 為英文", () => {
  assert.equal(FALLBACK_SCREENSHOT_LANGUAGE, "en-US");
});
