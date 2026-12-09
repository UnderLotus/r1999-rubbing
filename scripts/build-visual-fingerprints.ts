/**
 * Build compact binary visual fingerprint packs for offline browser matching:
 *   1. public/recognition/portraits.{json,bin} — vertical character/skin fingerprints
 *      - `--portraits-dir <dir>` rebuilds all portraits from a local directory
 *      - `--sync-portraits` incrementally fetches missing vertical portraits from
 *        Reverse-1999-CN-Asset (`singlebg/headicon_middle/{id}.png`) with UTTU
 *        (`https://assets.merui.net/headicon_middle/{id}.webp`) fallback
 *   2. public/recognition/psychubes.{json,bin} — alpha-masked psychube artwork fingerprints
 *      (always generated directly from public/assets/psychubes/)
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import sharp from "sharp";
import { recognitionCharacters } from "../src/data/recognition-catalog";
import { recognitionPsychubeIds } from "../src/data/recognition-psychubes";
import { withPipelineLock } from "./sync-lock";
import { fetchRemoteFile, isUpstreamRefreshError } from "./sync-refresh";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const OUT_DIR = path.join(ROOT, "public/recognition");
const PSYCHUBE_ASSETS_DIR = path.join(ROOT, "public/assets/psychubes");
const ASSET_REPO = "https://github.com/myssal/Reverse-1999-CN-Asset.git";
const ASSET_SOURCE_ROOT = path.join(tmpdir(), "r1999-box-rubbing-minimal-assets");
const UTTU_MIDDLE_URL = "https://assets.merui.net/headicon_middle/";

export const PORTRAIT_FP_WIDTH = 24;
export const PORTRAIT_FP_HEIGHT = 44;
export const PORTRAIT_Y_START = 0.02;
export const PORTRAIT_Y_END = 0.80;

export const PSYCHUBE_FP_WIDTH = 32;
export const PSYCHUBE_FP_HEIGHT = 28;

export interface PortraitFingerprintMeta {
  version: 1;
  width: number;
  height: number;
  yStart: number;
  yEnd: number;
  entries: Array<{ variantId: string; charId: string; validCount: number }>;
}

export interface PsychubeFingerprintMeta {
  version: 1;
  width: number;
  height: number;
  entries: Array<{ id: string; validCount: number }>;
}

function packRecord(rgb: Uint8Array, mask: Uint8Array): Buffer {
  const maskBytes = Math.ceil(mask.length / 8);
  const out = Buffer.alloc(rgb.length + maskBytes);
  out.set(rgb, 0);
  const offset = rgb.length;
  for (let i = 0; i < mask.length; i++) {
    if (mask[i]) out[offset + (i >> 3)] |= 1 << (i & 7);
  }
  return out;
}

async function encodePortraitFile(
  filePath: string,
): Promise<{ validCount: number; record: Buffer }> {
  const meta = await sharp(filePath).metadata();
  const origW = meta.width ?? 228;
  const origH = meta.height ?? 524;
  const cropTop = Math.round(origH * PORTRAIT_Y_START);
  const cropHeight = Math.max(
    1,
    Math.min(origH - cropTop, Math.round(origH * (PORTRAIT_Y_END - PORTRAIT_Y_START))),
  );

  const { data } = await sharp(filePath)
    .extract({ left: 0, top: cropTop, width: origW, height: cropHeight })
    .resize(PORTRAIT_FP_WIDTH, PORTRAIT_FP_HEIGHT, { fit: "fill" })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  const pixelCount = PORTRAIT_FP_WIDTH * PORTRAIT_FP_HEIGHT;
  const rgb = new Uint8Array(pixelCount * 3);
  const mask = new Uint8Array(pixelCount);
  let validCount = 0;

  for (let y = 0; y < PORTRAIT_FP_HEIGHT; y++) {
    const ny = PORTRAIT_Y_START + (y / PORTRAIT_FP_HEIGHT) * (PORTRAIT_Y_END - PORTRAIT_Y_START);
    for (let x = 0; x < PORTRAIT_FP_WIDTH; x++) {
      const nx = x / PORTRAIT_FP_WIDTH;
      const idx = y * PORTRAIT_FP_WIDTH + x;
      const p = idx * 4;
      const alpha = data[p + 3] ?? 0;
      const inTopLeftBadge = nx < 0.24 && ny < 0.14;
      const inTopRightBadge = nx > 0.80 && ny < 0.12;
      if (alpha >= 180 && !inTopLeftBadge && !inTopRightBadge) {
        mask[idx] = 1;
        validCount++;
      }
      rgb[idx * 3] = data[p] ?? 0;
      rgb[idx * 3 + 1] = data[p + 1] ?? 0;
      rgb[idx * 3 + 2] = data[p + 2] ?? 0;
    }
  }

  return { validCount, record: packRecord(rgb, mask) };
}

function loadExistingPortraits(): Map<string, { validCount: number; record: Buffer }> {
  const jsonFile = path.join(OUT_DIR, "portraits.json");
  const binFile = path.join(OUT_DIR, "portraits.bin");
  const map = new Map<string, { validCount: number; record: Buffer }>();
  if (!existsSync(jsonFile) || !existsSync(binFile)) return map;

  const meta = JSON.parse(readFileSync(jsonFile, "utf-8")) as PortraitFingerprintMeta;
  if (
    meta.version !== 1 ||
    meta.width !== PORTRAIT_FP_WIDTH ||
    meta.height !== PORTRAIT_FP_HEIGHT ||
    meta.yStart !== PORTRAIT_Y_START ||
    meta.yEnd !== PORTRAIT_Y_END
  ) {
    return map;
  }
  const bin = readFileSync(binFile);
  const pixelCount = meta.width * meta.height;
  const recordBytes = pixelCount * 3 + Math.ceil(pixelCount / 8);
  for (let i = 0; i < meta.entries.length; i++) {
    const entry = meta.entries[i]!;
    const start = i * recordBytes;
    const end = start + recordBytes;
    if (end <= bin.length) {
      map.set(entry.variantId, {
        validCount: entry.validCount,
        record: Buffer.from(bin.subarray(start, end)),
      });
    }
  }
  return map;
}

function writePortraitPack(
  entries: PortraitFingerprintMeta["entries"],
  chunks: Buffer[],
): void {
  mkdirSync(OUT_DIR, { recursive: true });
  const bin = Buffer.concat(chunks);
  const metaJson: PortraitFingerprintMeta = {
    version: 1,
    width: PORTRAIT_FP_WIDTH,
    height: PORTRAIT_FP_HEIGHT,
    yStart: PORTRAIT_Y_START,
    yEnd: PORTRAIT_Y_END,
    entries,
  };
  writeFileSync(path.join(OUT_DIR, "portraits.json"), JSON.stringify(metaJson));
  writeFileSync(path.join(OUT_DIR, "portraits.bin"), bin);
  console.log(`Built portraits pack: ${entries.length} variants, ${(bin.length / 1024).toFixed(1)} KB`);
}

async function buildPortraitsFromDir(portraitsDir: string): Promise<void> {
  const entries: PortraitFingerprintMeta["entries"] = [];
  const chunks: Buffer[] = [];
  const missing: string[] = [];

  for (const character of recognitionCharacters) {
    for (const variantId of character.variants) {
      const webpPath = path.join(portraitsDir, `${variantId}.webp`);
      const pngPath = path.join(portraitsDir, `${variantId}.png`);
      const filePath = existsSync(webpPath) ? webpPath : pngPath;
      if (!existsSync(filePath)) {
        missing.push(variantId);
        continue;
      }
      const { validCount, record } = await encodePortraitFile(filePath);
      entries.push({ variantId, charId: character.id, validCount });
      chunks.push(record);
    }
  }

  if (missing.length > 0) {
    throw new Error(`Missing ${missing.length} portrait files: ${missing.slice(0, 5).join(", ")}`);
  }

  writePortraitPack(entries, chunks);
}

function checkoutMiddlePortraits(variantIds: readonly string[]): Map<string, string> {
  const found = new Map<string, string>();
  if (variantIds.length === 0) return found;

  let reusedClone = existsSync(path.join(ASSET_SOURCE_ROOT, ".git"));
  if (reusedClone) {
    try {
      execFileSync("git", ["pull", "--depth", "1", "--ff-only"], {
        cwd: ASSET_SOURCE_ROOT,
        stdio: ["pipe", "pipe", "pipe"],
      });
    } catch {
      rmSync(ASSET_SOURCE_ROOT, { recursive: true, force: true });
      reusedClone = false;
    }
  }
  if (!reusedClone) {
    execFileSync(
      "git",
      ["clone", "--depth", "1", "--filter=blob:none", "--no-checkout", ASSET_REPO, ASSET_SOURCE_ROOT],
      { stdio: ["pipe", "pipe", "pipe"] },
    );
    execFileSync("git", ["sparse-checkout", "init", "--no-cone"], {
      cwd: ASSET_SOURCE_ROOT,
      stdio: ["pipe", "pipe", "pipe"],
    });
  }

  const treeOut = execFileSync(
    "git",
    ["ls-tree", "-r", "--name-only", "HEAD", "--", "singlebg/headicon_middle"],
    { cwd: ASSET_SOURCE_ROOT, encoding: "utf-8", maxBuffer: 32 * 1024 * 1024 },
  );
  const treePaths = new Set(treeOut.split(/\r?\n/));
  const wantedPaths = variantIds
    .map((id) => `singlebg/headicon_middle/${id}.png`)
    .filter((p) => treePaths.has(p));

  if (wantedPaths.length > 0) {
    execFileSync("git", ["sparse-checkout", "add", "--stdin"], {
      cwd: ASSET_SOURCE_ROOT,
      input: wantedPaths.join("\n") + "\n",
      encoding: "utf-8",
      stdio: ["pipe", "pipe", "pipe"],
    });
    if (!reusedClone) {
      execFileSync("git", ["checkout"], {
        cwd: ASSET_SOURCE_ROOT,
        stdio: ["pipe", "pipe", "pipe"],
      });
    }
    for (const id of variantIds) {
      const fullPath = path.join(ASSET_SOURCE_ROOT, `singlebg/headicon_middle/${id}.png`);
      if (existsSync(fullPath)) found.set(id, fullPath);
    }
  }

  return found;
}

async function syncPortraitsIncrementally(): Promise<void> {
  const existing = loadExistingPortraits();
  const needed: Array<{ variantId: string; charId: string }> = [];
  for (const character of recognitionCharacters) {
    for (const variantId of character.variants) {
      needed.push({ variantId, charId: character.id });
    }
  }

  const missingIds = needed
    .map((item) => item.variantId)
    .filter((id) => !existing.has(id));

  let addedFromCn = 0;
  let addedFromUttu = 0;
  const stillMissing: string[] = [];

  if (missingIds.length > 0) {
    console.log(`Fetching ${missingIds.length} new vertical portrait(s) for fingerprint pack...`);
    const cnFiles = checkoutMiddlePortraits(missingIds);
    const tempDir = mkdtempSync(path.join(tmpdir(), "r1999-uttu-middle-"));
    try {
      for (const id of missingIds) {
        const cnFile = cnFiles.get(id);
        if (cnFile) {
          existing.set(id, await encodePortraitFile(cnFile));
          addedFromCn++;
          continue;
        }
        const uttuFile = path.join(tempDir, `${id}.webp`);
        try {
          fetchRemoteFile(`${UTTU_MIDDLE_URL}${id}.webp`, uttuFile, 60, 2);
          existing.set(id, await encodePortraitFile(uttuFile));
          addedFromUttu++;
        } catch (err) {
          if (!isUpstreamRefreshError(err)) throw err;
          stillMissing.push(id);
        }
      }
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
    console.log(
      `  ✓ portraits synced: +${addedFromCn} from CN-Asset, +${addedFromUttu} from UTTU, ${stillMissing.length} unavailable`,
    );
    if (stillMissing.length > 0) {
      console.warn(`  warning: unavailable vertical portraits: ${stillMissing.join(", ")}`);
    }
  }

  const entries: PortraitFingerprintMeta["entries"] = [];
  const chunks: Buffer[] = [];
  for (const item of needed) {
    const rec = existing.get(item.variantId);
    if (!rec) continue;
    entries.push({
      variantId: item.variantId,
      charId: item.charId,
      validCount: rec.validCount,
    });
    chunks.push(rec.record);
  }
  writePortraitPack(entries, chunks);
}

async function buildPsychubes(): Promise<void> {
  mkdirSync(OUT_DIR, { recursive: true });
  const entries: PsychubeFingerprintMeta["entries"] = [];
  const chunks: Buffer[] = [];

  for (const id of recognitionPsychubeIds) {
    const filePath = path.join(PSYCHUBE_ASSETS_DIR, `${id}.webp`);
    if (!existsSync(filePath)) {
      throw new Error(`Missing psychube asset: ${filePath}`);
    }
    const { data } = await sharp(filePath)
      .resize(PSYCHUBE_FP_WIDTH, PSYCHUBE_FP_HEIGHT, { fit: "fill" })
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });

    const pixelCount = PSYCHUBE_FP_WIDTH * PSYCHUBE_FP_HEIGHT;
    const rgb = new Uint8Array(pixelCount * 3);
    const mask = new Uint8Array(pixelCount);
    let validCount = 0;

    for (let i = 0; i < pixelCount; i++) {
      const p = i * 4;
      const alpha = data[p + 3] ?? 0;
      if (alpha >= 200) {
        mask[i] = 1;
        validCount++;
      }
      rgb[i * 3] = data[p] ?? 0;
      rgb[i * 3 + 1] = data[p + 1] ?? 0;
      rgb[i * 3 + 2] = data[p + 2] ?? 0;
    }

    entries.push({ id, validCount });
    chunks.push(packRecord(rgb, mask));
  }

  const bin = Buffer.concat(chunks);
  const metaJson: PsychubeFingerprintMeta = {
    version: 1,
    width: PSYCHUBE_FP_WIDTH,
    height: PSYCHUBE_FP_HEIGHT,
    entries,
  };
  writeFileSync(path.join(OUT_DIR, "psychubes.json"), JSON.stringify(metaJson));
  writeFileSync(path.join(OUT_DIR, "psychubes.bin"), bin);
  console.log(`Built psychubes pack: ${entries.length} items, ${(bin.length / 1024).toFixed(1)} KB`);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  let portraitsDir: string | null = null;
  let syncPortraits = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--portraits-dir" && args[i + 1]) {
      portraitsDir = path.resolve(args[++i]!);
    } else if (args[i] === "--sync-portraits") {
      syncPortraits = true;
    }
  }
  await buildPsychubes();
  if (portraitsDir) {
    await buildPortraitsFromDir(portraitsDir);
  } else if (syncPortraits) {
    await withPipelineLock(syncPortraitsIncrementally);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
