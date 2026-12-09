/** 辨識用最小角色字典與心相清單的型別（spec §3.3）；內容由 scripts/build-recognition-catalog.ts 產出。 */

/** 五國語系名稱鍵：cn、tw、en、jp、kr（spec §4.2）。 */
export type RecognitionNameLang = "zh-CN" | "zh-TW" | "en-US" | "ja-JP" | "ko-KR";

/** 上游 catalog 名稱欄位的語系順序；取代名稱的唯一權威來源（spec §3.3）。 */
export const RECOGNITION_NAME_LANGS: readonly RecognitionNameLang[] = [
  "zh-CN",
  "zh-TW",
  "en-US",
  "ja-JP",
  "ko-KR",
];

/**
 * Build 階段產出的單一角色字典項（spec §3.3）。
 * 角色一律以 4 位 Base ID 表示；名稱僅供 OCR 比對，永不作為持久化 key。
 */
export interface RecognitionCharacter {
  /** 官方 4 位 Base ID（如 "3105"）。 */
  id: string;
  /** Roster 角色 key，等於 `{id}01`。 */
  rosterId: string;
  /** 五國語系名稱集合（cn/tw/en/jp/kr 去重後的非空名稱），供精確與模糊比對。 */
  names: string[];
  /** 依語系索引的顯示名稱（缺翻譯語系省略 key）。 */
  displayNames?: Partial<Record<RecognitionNameLang, string>>;
  /** 海外服是否已實裝；未實裝角色不應出現在截圖中。 */
  released: boolean;
  /** 上游內部值，語意未定義，不得自行推導（spec §3.3）。 */
  rarity: number | null;
  /** 洞悉合法上限，直接沿用上游。 */
  maxInsight: 2 | 3;
  /** 6 位初始 variant ID，等於 rosterId。 */
  defaultVariant: string;
  /** 該角色所有 variant ID（default/insight/skin），即 §4.5 皮膚候選集合。 */
  variants: string[];
  /** 海外服尚未實裝的 skin variant ID（僅未來視開啟時顯示）。 */
  unreleasedVariants?: string[];
}

export interface RecognitionPsychube {
  id: string;
  names: Partial<Record<RecognitionNameLang, string>>;
  rarity: number | null;
  released: boolean;
}
