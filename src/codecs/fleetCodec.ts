/**
 * Self-contained r1999-timekeeper-fleet v6 URL share token codec (`#p=<token>`).
 * Wire-compatible with r1999-timekeeper-fleet SHARE_VERSION=6 (14-bit official ID +
 * Elias-gamma delta encoding, compact v5 build encoding, 27-bit v6 variant ID,
 * compact v5 psychube imprint encoding, 4 empty teams).
 */
import { recognitionCharacters } from "../data/recognition-catalog";
import { recognitionPsychubeIds } from "../data/recognition-psychubes";
import type { ConfirmedCharacter, ConfirmedPsychube } from "../recognition/contract";
import type { RecognitionCharacter } from "../types/recognition-catalog";

import { FLEET_URL } from "../utils/site-links";

export const FLEET_BASE_URL = FLEET_URL;

const SHARE_VERSION = 6;
const VERSION_BITS = 4;
const COLLECTION_COUNT_BITS = 10;
const OFFICIAL_ID_BITS = 14;
const VARIANT_ID_BITS = 27;
const MAX_OFFICIAL_ID = (1 << OFFICIAL_ID_BITS) - 1;
const MAX_COLLECTION_COUNT = (1 << COLLECTION_COUNT_BITS) - 1;
const MAX_VARIANT_ID = (1 << VARIANT_ID_BITS) - 1;
const TEAM_COUNT = 4;
const SLOTS_PER_TEAM = 4;
const DEFAULT_RESONANCE = 1;

const ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

const LEVEL_CAPS: Record<0 | 1 | 2 | 3, number> = {
  0: 30,
  1: 40,
  2: 50,
  3: 60,
};

export interface FleetDecodedCharacter {
  insight: 0 | 1 | 2 | 3;
  level: number;
  portray: number;
  resonance: number;
  activeVariant: string | null;
}

export interface FleetDecodedProfile {
  characters: Record<string, FleetDecodedCharacter>;
  psychubes: Record<string, number>;
}

class BitWriter {
  bits: number[] = [];

  put(value: number, width: number): void {
    for (let i = width - 1; i >= 0; i--) this.bits.push((value >> i) & 1);
  }

  putPositiveGamma(value: number): void {
    if (!Number.isInteger(value) || value <= 0 || value > MAX_OFFICIAL_ID) {
      throw new RangeError(`Invalid positive delta: ${value}`);
    }
    const width = Math.floor(Math.log2(value));
    this.put(0, width);
    this.put(value, width + 1);
  }

  bytes(): Uint8Array {
    const out = new Uint8Array(Math.ceil(this.bits.length / 8));
    for (let i = 0; i < this.bits.length; i++) {
      if (this.bits[i]) out[i >> 3] = (out[i >> 3] ?? 0) | (1 << (7 - (i & 7)));
    }
    return out;
  }
}

class BitReader {
  position = 0;

  constructor(private readonly bytes: Uint8Array) {}

  get(width: number): number | null {
    if (this.position + width > this.bytes.length * 8) return null;
    let value = 0;
    for (let i = 0; i < width; i++) {
      const p = this.position++;
      value = (value << 1) | (((this.bytes[p >> 3] ?? 0) >> (7 - (p & 7))) & 1);
    }
    return value;
  }

  getPositiveGamma(): number | null {
    let leadingZeros = 0;
    while (true) {
      const bit = this.get(1);
      if (bit === null) return null;
      if (bit === 1) break;
      leadingZeros++;
      if (leadingZeros >= OFFICIAL_ID_BITS) return null;
    }
    const remainder = this.get(leadingZeros);
    if (remainder === null) return null;
    return (1 << leadingZeros) | remainder;
  }

  paddingIsCanonical(): boolean {
    const remaining = this.bytes.length * 8 - this.position;
    if (remaining > 7) return false;
    while (this.position < this.bytes.length * 8) {
      if (this.get(1) !== 0) return false;
    }
    return true;
  }
}

function toBase64Url(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!;
    const b = i + 1 < bytes.length ? bytes[i + 1]! : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2]! : 0;
    out += ALPHABET[a >> 2]! + ALPHABET[((a & 3) << 4) | (b >> 4)]!;
    if (i + 1 < bytes.length) out += ALPHABET[((b & 15) << 2) | (c >> 6)]!;
    if (i + 2 < bytes.length) out += ALPHABET[c & 63]!;
  }
  return out;
}

function fromBase64Url(token: string): Uint8Array | null {
  if (!token || !/^[A-Za-z0-9_-]+$/.test(token)) return null;
  const index = new Map([...ALPHABET].map((ch, i) => [ch, i]));
  const bytes: number[] = [];
  let acc = 0;
  let bits = 0;
  for (const ch of token) {
    const value = index.get(ch);
    if (value === undefined) return null;
    acc = (acc << 6) | value;
    bits += 6;
    while (bits >= 8) {
      bits -= 8;
      bytes.push((acc >> bits) & 255);
      acc &= (1 << bits) - 1;
    }
  }
  if (bits > 0 && acc !== 0) return null;
  const result = Uint8Array.from(bytes);
  return toBase64Url(result) === token ? result : null;
}

function numericId(id: string): number | null {
  if (!/^\d+$/.test(id)) return null;
  const value = Number(id);
  return value > 0 && value <= MAX_OFFICIAL_ID ? value : null;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

function referenceWidth(count: number): number {
  return count === 0 ? 0 : Math.ceil(Math.log2(count + 1));
}

function putOwnedId(writer: BitWriter, id: number, previousId: number | null): void {
  if (previousId === null) writer.put(id, OFFICIAL_ID_BITS);
  else writer.putPositiveGamma(id - previousId);
}

function getOwnedId(reader: BitReader, previousId: number | null): number | null {
  const id =
    previousId === null
      ? reader.get(OFFICIAL_ID_BITS)
      : (() => {
          const delta = reader.getPositiveGamma();
          return delta === null ? null : previousId + delta;
        })();
  if (id === null || id <= 0 || id > MAX_OFFICIAL_ID) return null;
  if (previousId !== null && id <= previousId) return null;
  return id;
}

function putV5Build(
  writer: BitWriter,
  insight: 0 | 1 | 2 | 3,
  level: number,
  portray: number,
  resonance: number,
): void {
  const cleanInsight = clamp(insight, 0, 3);
  const cleanLevel = clamp(level, 1, 64);
  const cleanPortray = clamp(portray, 0, 5);
  const cleanResonance = clamp(resonance, 0, 15);

  const isOwnedOnly =
    cleanInsight === 0 && cleanLevel === 1 && cleanPortray === 0 && cleanResonance === 1;
  const isInsightThreeMax = cleanInsight === 3 && cleanLevel === 60;

  if (isOwnedOnly) {
    writer.put(0, 1);
    return;
  }
  if (isInsightThreeMax) {
    writer.put(2, 2);
    writer.put(cleanPortray === 0 ? 0 : 1, 1);
    if (cleanPortray !== 0) writer.put(cleanPortray, 3);
    writer.put(cleanResonance === 10 ? 0 : 1, 1);
    if (cleanResonance !== 10) writer.put(cleanResonance, 4);
    return;
  }
  writer.put(3, 2);
  writer.put(cleanInsight, 2);
  writer.put(cleanLevel - 1, 6);
  writer.put(cleanPortray, 3);
  writer.put(cleanResonance, 4);
}

function getV5Build(
  reader: BitReader,
): Omit<FleetDecodedCharacter, "activeVariant"> | null {
  const first = reader.get(1);
  if (first === null) return null;
  if (first === 0) return { insight: 0, level: 1, portray: 0, resonance: 1 };
  const second = reader.get(1);
  if (second === null) return null;
  if (second === 0) {
    const hasPortray = reader.get(1);
    if (hasPortray === null) return null;
    const portray = hasPortray ? reader.get(3) : 0;
    if (portray === null) return null;
    const hasResonance = reader.get(1);
    if (hasResonance === null) return null;
    const resonance = hasResonance ? reader.get(4) : 10;
    if (resonance === null) return null;
    return { insight: 3, level: 60, portray, resonance };
  }
  const insight = reader.get(2);
  const level = reader.get(6);
  const portray = reader.get(3);
  const resonance = reader.get(4);
  if (insight === null || level === null || portray === null || resonance === null) return null;
  return {
    insight: insight as 0 | 1 | 2 | 3,
    level: level + 1,
    portray,
    resonance,
  };
}

function putV6Variant(
  writer: BitWriter,
  def: RecognitionCharacter,
  activeVariant: string | null,
): void {
  const validVariant =
    activeVariant &&
    activeVariant !== def.defaultVariant &&
    def.variants.includes(activeVariant)
      ? activeVariant
      : null;

  if (validVariant === null) {
    writer.put(0, 1);
    return;
  }
  if (!/^\d+$/.test(validVariant)) {
    throw new RangeError(`Variant ID ${validVariant} is not numeric`);
  }
  const numericVariant = Number(validVariant);
  if (!Number.isSafeInteger(numericVariant) || numericVariant <= 0 || numericVariant > MAX_VARIANT_ID) {
    throw new RangeError(`Variant ID ${validVariant} exceeds 27-bit wire range`);
  }
  writer.put(1, 1);
  writer.put(numericVariant, VARIANT_ID_BITS);
}

function getV6Variant(reader: BitReader): string | null | undefined {
  const hasVariant = reader.get(1);
  if (hasVariant === null) return undefined;
  if (!hasVariant) return null;
  const numericVariant = reader.get(VARIANT_ID_BITS);
  return numericVariant === null || numericVariant === 0 ? undefined : String(numericVariant);
}

function putV5Imprint(writer: BitWriter, imprint: number): void {
  const clean = clamp(imprint, 1, 5);
  writer.put(clean === 1 ? 0 : 1, 1);
  if (clean !== 1) writer.put(clean - 2, 2);
}

function getV5Imprint(reader: BitReader): number | null {
  const escaped = reader.get(1);
  if (escaped === null) return null;
  if (!escaped) return 1;
  const value = reader.get(2);
  return value === null ? null : value + 2;
}

export function encodeFleetShareToken(
  characters: readonly ConfirmedCharacter[],
  psychubes: readonly ConfirmedPsychube[] = [],
  catalog: readonly RecognitionCharacter[] = recognitionCharacters,
  psychubeIds: readonly string[] = recognitionPsychubeIds,
): string {
  const charById = new Map(catalog.map((c) => [c.id, c]));
  const knownPsychubes = new Set(psychubeIds);

  const uniqueChars = new Map<string, ConfirmedCharacter>();
  for (const ch of characters) {
    if (!uniqueChars.has(ch.id) && numericId(ch.id) !== null && charById.has(ch.id)) {
      uniqueChars.set(ch.id, ch);
    }
  }
  const sortedChars = [...uniqueChars.values()].sort((a, b) => Number(a.id) - Number(b.id));
  if (sortedChars.length > MAX_COLLECTION_COUNT) {
    throw new RangeError(`Character count ${sortedChars.length} exceeds max ${MAX_COLLECTION_COUNT}`);
  }

  const uniquePsy = new Map<string, number>();
  for (const p of psychubes) {
    if (!uniquePsy.has(p.psychubeId) && numericId(p.psychubeId) !== null && knownPsychubes.has(p.psychubeId)) {
      uniquePsy.set(p.psychubeId, p.amplification);
    }
  }
  const sortedPsy = [...uniquePsy.entries()].sort(([a], [b]) => Number(a) - Number(b));
  if (sortedPsy.length > MAX_COLLECTION_COUNT) {
    throw new RangeError(`Psychube count ${sortedPsy.length} exceeds max ${MAX_COLLECTION_COUNT}`);
  }

  const writer = new BitWriter();
  writer.put(SHARE_VERSION, VERSION_BITS);

  writer.put(sortedChars.length, COLLECTION_COUNT_BITS);
  let previousId: number | null = null;
  for (const ch of sortedChars) {
    const idNumber = Number(ch.id);
    const def = charById.get(ch.id)!;
    const cleanInsight = Math.min(def.maxInsight, ch.insight) as 0 | 1 | 2 | 3;
    const cleanLevel = clamp(ch.level, 1, LEVEL_CAPS[cleanInsight]);
    putOwnedId(writer, idNumber, previousId);
    previousId = idNumber;
    putV5Build(writer, cleanInsight, cleanLevel, ch.portray, DEFAULT_RESONANCE);
    putV6Variant(writer, def, ch.variant);
  }

  writer.put(sortedPsy.length, COLLECTION_COUNT_BITS);
  previousId = null;
  for (const [id, amp] of sortedPsy) {
    const idNumber = Number(id);
    putOwnedId(writer, idNumber, previousId);
    previousId = idNumber;
    putV5Imprint(writer, amp);
  }

  // 4 empty teams (0-byte name + zero references)
  const charRefWidth = referenceWidth(sortedChars.length);
  const psyRefWidth = referenceWidth(sortedPsy.length);
  for (let t = 0; t < TEAM_COUNT; t++) {
    writer.put(0, 6); // empty team name
    for (let s = 0; s < SLOTS_PER_TEAM; s++) {
      writer.put(0, charRefWidth);
      writer.put(0, psyRefWidth);
      writer.put(0, psyRefWidth);
    }
  }

  return toBase64Url(writer.bytes());
}

export function decodeFleetShareToken(
  token: string,
  catalog: readonly RecognitionCharacter[] = recognitionCharacters,
  psychubeIds: readonly string[] = recognitionPsychubeIds,
): FleetDecodedProfile | null {
  const bytes = fromBase64Url(token);
  if (!bytes) return null;
  const reader = new BitReader(bytes);
  const version = reader.get(VERSION_BITS);
  if (version !== SHARE_VERSION) return null;

  const charById = new Map(catalog.map((c) => [c.id, c]));
  const knownPsychubes = new Set(psychubeIds);
  const characters: Record<string, FleetDecodedCharacter> = {};
  const psychubes: Record<string, number> = {};

  const charCount = reader.get(COLLECTION_COUNT_BITS);
  if (charCount === null) return null;
  let previousId: number | null = null;
  for (let i = 0; i < charCount; i++) {
    const idNumber = getOwnedId(reader, previousId);
    if (idNumber === null) return null;
    previousId = idNumber;
    const build = getV5Build(reader);
    const variantId = getV6Variant(reader);
    if (!build || variantId === undefined) return null;
    const id = String(idNumber);
    const def = charById.get(id);
    if (!def) continue;
    const cleanInsight = Math.min(def.maxInsight, build.insight) as 0 | 1 | 2 | 3;
    characters[id] = {
      insight: cleanInsight,
      level: clamp(build.level, 1, LEVEL_CAPS[cleanInsight]),
      portray: clamp(build.portray, 0, 5),
      resonance: clamp(build.resonance, 0, 15),
      activeVariant: variantId && def.variants.includes(variantId) ? variantId : null,
    };
  }

  const psyCount = reader.get(COLLECTION_COUNT_BITS);
  if (psyCount === null) return null;
  previousId = null;
  for (let i = 0; i < psyCount; i++) {
    const idNumber = getOwnedId(reader, previousId);
    if (idNumber === null) return null;
    previousId = idNumber;
    const imprint = getV5Imprint(reader);
    if (imprint === null) return null;
    const id = String(idNumber);
    if (knownPsychubes.has(id)) psychubes[id] = imprint;
  }

  const charRefWidth = referenceWidth(charCount);
  const psyRefWidth = referenceWidth(psyCount);
  for (let t = 0; t < TEAM_COUNT; t++) {
    const nameLen = reader.get(6);
    if (nameLen === null || nameLen > 48) return null;
    for (let b = 0; b < nameLen; b++) {
      if (reader.get(8) === null) return null;
    }
    for (let s = 0; s < SLOTS_PER_TEAM; s++) {
      if (
        reader.get(charRefWidth) === null ||
        reader.get(psyRefWidth) === null ||
        reader.get(psyRefWidth) === null
      ) {
        return null;
      }
    }
  }

  if (!reader.paddingIsCanonical()) return null;
  return { characters, psychubes };
}
