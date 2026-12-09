import { recognitionCharacters } from "../data/recognition-catalog";
import { recognitionPsychubes } from "../data/recognition-psychube-details";
import type { ScreenshotLanguage } from "../recognition/languages";
import type {
  RecognitionCharacter,
  RecognitionPsychube,
} from "../types/recognition-catalog";

export const LEVEL_CAPS: Readonly<Record<0 | 1 | 2 | 3, number>> = {
  0: 30,
  1: 40,
  2: 50,
  3: 60,
};

export const characterById = new Map<string, RecognitionCharacter>(
  recognitionCharacters.map((c) => [c.id, c]),
);

export const psychubeById = new Map<string, RecognitionPsychube>(
  recognitionPsychubes.map((p) => [p.id, p]),
);

export function getCharacterName(id: string, lang: ScreenshotLanguage): string {
  const def = characterById.get(id);
  if (!def) return id;
  const localized = def.displayNames?.[lang]?.trim();
  if (localized) return localized;
  return def.displayNames?.["zh-TW"] || def.displayNames?.["en-US"] || def.names[0] || id;
}

export function getPsychubeName(id: string, lang: ScreenshotLanguage): string {
  const def = psychubeById.get(id);
  if (!def) return id;
  const localized = def.names[lang]?.trim();
  if (localized) return localized;
  return def.names["zh-TW"] || def.names["en-US"] || def.names["zh-CN"] || id;
}

export function clampLevelForInsight(level: number, insight: 0 | 1 | 2 | 3): number {
  const cap = LEVEL_CAPS[insight];
  return Math.max(1, Math.min(cap, Math.round(level) || 1));
}

export function isCharacterVisible(charId: string, showFutureSight: boolean): boolean {
  if (showFutureSight) return true;
  return characterById.get(charId)?.released !== false;
}

export function isPsychubeVisible(psychubeId: string, showFutureSight: boolean): boolean {
  if (showFutureSight) return true;
  return psychubeById.get(psychubeId)?.released !== false;
}

export function isVariantVisible(
  charId: string,
  variantId: string,
  showFutureSight: boolean,
): boolean {
  if (showFutureSight) return true;
  const def = characterById.get(charId);
  if (!def) return true;
  if (def.released === false) return false;
  return !def.unreleasedVariants?.includes(variantId);
}

export function getVisibleVariants(charId: string, showFutureSight: boolean): string[] {
  const def = characterById.get(charId);
  if (!def) return [];
  if (showFutureSight || !def.unreleasedVariants?.length) return def.variants;
  const hidden = new Set(def.unreleasedVariants);
  return def.variants.filter((v) => !hidden.has(v));
}

export function resolveVisibleVariant(
  charId: string,
  variantId: string | null,
  showFutureSight: boolean,
): string {
  const def = characterById.get(charId);
  const fallback = def?.defaultVariant ?? `${charId}01`;
  if (!variantId) return fallback;
  if (isVariantVisible(charId, variantId, showFutureSight)) return variantId;
  return fallback;
}
