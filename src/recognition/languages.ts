/**
 * 五國介面／顯示語系（zh-CN / zh-TW / en-US / ja-JP / ko-KR）。
 * 預設跟隨瀏覽器語系，未支援者 fallback 繁體中文。
 */

export type ScreenshotLanguage = "zh-CN" | "zh-TW" | "en-US" | "ja-JP" | "ko-KR";

export interface ScreenshotLanguageOption {
  code: ScreenshotLanguage;
  /** 語系切換按鈕短標（與 Fleet LangSwitcher 一致）。 */
  label: string;
}

export const SCREENSHOT_LANGUAGES: readonly ScreenshotLanguageOption[] = [
  { code: "zh-CN", label: "CN" },
  { code: "zh-TW", label: "TW" },
  { code: "en-US", label: "EN" },
  { code: "ja-JP", label: "JP" },
  { code: "ko-KR", label: "KR" },
];

export const FALLBACK_SCREENSHOT_LANGUAGE: ScreenshotLanguage = "zh-TW";

const TRADITIONAL_CHINESE_TAGS = ["zh-tw", "zh-hk", "zh-mo", "zh-hant"];

function isTraditionalChinese(tag: string): boolean {
  return TRADITIONAL_CHINESE_TAGS.some(
    (prefix) => tag === prefix || tag.startsWith(`${prefix}-`),
  );
}

/** 瀏覽器語系（navigator.language）→ 支援語系；未支援者回傳繁體中文。 */
export function detectScreenshotLanguage(
  browserLanguage: string,
): ScreenshotLanguage {
  const tag = browserLanguage.trim().replaceAll("_", "-").toLowerCase();

  if (tag === "zh" || tag.startsWith("zh-")) {
    return isTraditionalChinese(tag) ? "zh-TW" : "zh-CN";
  }
  if (tag === "ja" || tag.startsWith("ja-")) return "ja-JP";
  if (tag === "ko" || tag.startsWith("ko-")) return "ko-KR";
  if (tag === "en" || tag.startsWith("en-")) return "en-US";
  return FALLBACK_SCREENSHOT_LANGUAGE;
}
