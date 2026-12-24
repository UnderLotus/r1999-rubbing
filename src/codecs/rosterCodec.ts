/**
 * Self-contained r1999-roster v2 URL share token codec (`#b=<token>`).
 * Wire-compatible with r1999-roster v2 (4-bit version=2, 14-bit baseId, 3-bit portray,
 * 27-bit canonical numeric variantId). Wired directly to this repo's recognition catalog.
 */
import { recognitionCharacters } from "../data/recognition-catalog";
import type { ConfirmedCharacter } from "../recognition/contract";
import type { RecognitionCharacter } from "../types/recognition-catalog";

import { ROSTER_URL } from "../utils/site-links";

export const ROSTER_BASE_URL = ROSTER_URL;

const V2_VERSION = 2;
const BASE_ID_BITS = 14;
const VARIANT_ID_BITS = 27;
const COUNT_BITS = 8;
const MAX_BASE_ID = 2 ** BASE_ID_BITS - 1;
const MAX_VARIANT_ID = 2 ** VARIANT_ID_BITS - 1;
const MAX_COUNT = 2 ** COUNT_BITS - 1;

const B64_ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

export interface RosterDecodedPayload {
  characters: Record<string, { owned: true; portray: number }>;
  activeVariant: Record<string, string>;
  customVariants: Record<string, true>;
  defaultSkinMode: "initial" | "insight";
  showFutureSight: boolean;
}

function toBase64Url(data: Uint8Array): string {
  let out = "";
  for (let i = 0; i < data.length; i += 3) {
    const b0 = data[i]!;
    const b1 = i + 1 < data.length ? data[i + 1]! : 0;
    const b2 = i + 2 < data.length ? data[i + 2]! : 0;
    out += B64_ALPHABET[b0 >> 2]!;
    out += B64_ALPHABET[((b0 & 3) << 4) | (b1 >> 4)]!;
    if (i + 1 < data.length) out += B64_ALPHABET[((b1 & 15) << 2) | (b2 >> 6)]!;
    if (i + 2 < data.length) out += B64_ALPHABET[b2 & 63]!;
  }
  return out;
}

function fromBase64Url(token: string): Uint8Array | null {
  if (!token || !/^[A-Za-z0-9_-]+$/.test(token)) return null;
  const index = new Map([...B64_ALPHABET].map((ch, i) => [ch, i]));
  const bytes: number[] = [];
  let acc = 0;
  let bits = 0;
  for (const ch of token) {
    const value = index.get(ch);
    if (value === undefined) return null;
    acc = (acc << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((acc >> bits) & 0xff);
    }
  }
  const raw = new Uint8Array(bytes);
  return toBase64Url(raw) === token ? raw : null;
}

function buildCatalogIndex(catalog: readonly RecognitionCharacter[]) {
  const byId = new Map<string, RecognitionCharacter>();
  const byBaseNumber = new Map<number, RecognitionCharacter>();
  for (const entry of catalog) {
    byId.set(entry.id, entry);
    const num = Number(entry.id);
    if (Number.isSafeInteger(num)) byBaseNumber.set(num, entry);
  }
  return { byId, byBaseNumber };
}

function requireWireInteger(value: number, max: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 0 || value > max) {
    throw new RangeError(`${label} ${value} cannot be represented in Roster share token`);
  }
}

function canonicalWireVariantId(variantId: string): number | null {
  if (!/^(?:0|[1-9]\d*)$/.test(variantId)) return null;
  const numeric = Number(variantId);
  if (!Number.isSafeInteger(numeric) || numeric > MAX_VARIANT_ID) return null;
  if (String(numeric) !== variantId) return null;
  return numeric;
}

function normalizePortray(value: number): number {
  if (!Number.isFinite(value) || !Number.isInteger(value)) return 0;
  return Math.min(5, Math.max(0, value));
}

export function encodeRosterShareCode(
  characters: readonly ConfirmedCharacter[],
  catalog: readonly RecognitionCharacter[] = recognitionCharacters,
  options: { showFutureSight?: boolean } = {},
): string {
  const { byId } = buildCatalogIndex(catalog);
  const seen = new Set<string>();
  const owned: Array<[number, number]> = [];
  const skins: Array<[number, number]> = [];

  for (const item of characters) {
    if (seen.has(item.id)) continue;
    const def = byId.get(item.id);
    if (!def) continue;
    const baseId = Number(def.id);
    requireWireInteger(baseId, MAX_BASE_ID, `Character ${def.id} baseId`);
    seen.add(def.id);
    owned.push([baseId, normalizePortray(item.portray)]);

    if (
      item.variant &&
      item.variant !== def.defaultVariant &&
      def.variants.includes(item.variant)
    ) {
      const variantNum = canonicalWireVariantId(item.variant);
      if (variantNum !== null) {
        skins.push([baseId, variantNum]);
      }
    }
  }

  if (owned.length > MAX_COUNT) {
    throw new RangeError(`Character count ${owned.length} exceeds Roster share token max ${MAX_COUNT}`);
  }
  owned.sort((a, b) => a[0] - b[0]);
  skins.sort((a, b) => a[0] - b[0] || a[1] - b[1]);

  const bits: boolean[] = [];
  const put = (value: number, width: number): void => {
    requireWireInteger(value, 2 ** width - 1, `Value ${value}`);
    for (let i = width - 1; i >= 0; i--) {
      bits.push(Math.floor(value / 2 ** i) % 2 === 1);
    }
  };

  put(V2_VERSION, 4);
  put(0, 1); // defaultSkinMode = "initial"
  put(options.showFutureSight ? 1 : 0, 1); // showFutureSight
  put(skins.length > 0 ? 1 : 0, 1);
  put(owned.length, COUNT_BITS);
  for (const [baseId, portray] of owned) {
    put(baseId, BASE_ID_BITS);
    put(portray, 3);
  }
  if (skins.length > 0) {
    put(skins.length, COUNT_BITS);
    for (const [baseId, variantNumber] of skins) {
      put(baseId, BASE_ID_BITS);
      put(variantNumber, VARIANT_ID_BITS);
    }
  }

  const bytes = new Uint8Array(Math.ceil(bits.length / 8));
  for (let i = 0; i < bits.length; i++) {
    if (bits[i]) bytes[i >> 3] = (bytes[i >> 3] ?? 0) | (1 << (7 - (i & 7)));
  }
  return toBase64Url(bytes);
}

export function decodeRosterShareCode(
  token: string,
  catalog: readonly RecognitionCharacter[] = recognitionCharacters,
): RosterDecodedPayload | null {
  const raw = fromBase64Url(token);
  if (!raw) return null;
  const bits: boolean[] = [];
  for (const byte of raw) {
    for (let i = 7; i >= 0; i--) bits.push(((byte >> i) & 1) === 1);
  }
  let pos = 0;
  const get = (n: number): number | null => {
    if (pos + n > bits.length) return null;
    let value = 0;
    for (let i = 0; i < n; i++) value = value * 2 + (bits[pos++] ? 1 : 0);
    return value;
  };

  const version = get(4);
  if (version !== V2_VERSION) return null;
  const skinModeBit = get(1);
  const futureBit = get(1);
  const hasSkins = get(1);
  const charCount = get(COUNT_BITS);
  if (skinModeBit === null || futureBit === null || hasSkins === null || charCount === null) return null;

  const { byBaseNumber } = buildCatalogIndex(catalog);
  const characters: Record<string, { owned: true; portray: number }> = {};
  for (let i = 0; i < charCount; i++) {
    const baseId = get(BASE_ID_BITS);
    const portray = get(3);
    if (baseId === null || portray === null) return null;
    const def = byBaseNumber.get(baseId);
    if (!def) continue;
    characters[def.rosterId] = { owned: true, portray: normalizePortray(portray) };
  }

  const activeVariant: Record<string, string> = {};
  const customVariants: Record<string, true> = {};
  if (hasSkins === 1) {
    const skinCount = get(COUNT_BITS);
    if (skinCount === null) return null;
    for (let i = 0; i < skinCount; i++) {
      const baseId = get(BASE_ID_BITS);
      const variantNum = get(VARIANT_ID_BITS);
      if (baseId === null || variantNum === null) return null;
      const def = byBaseNumber.get(baseId);
      const variantId = String(variantNum);
      if (!def || !characters[def.rosterId]) continue;
      if (!def.variants.includes(variantId)) continue;
      activeVariant[def.rosterId] = variantId;
      customVariants[def.rosterId] = true;
    }
  }

  if (Math.ceil(pos / 8) !== bits.length / 8) return null;
  for (let i = pos; i < bits.length; i++) if (bits[i]) return null;

  return {
    characters,
    activeVariant,
    customVariants,
    defaultSkinMode: skinModeBit === 1 ? "insight" : "initial",
    showFutureSight: futureBit === 1,
  };
}
