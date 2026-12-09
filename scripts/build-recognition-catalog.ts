/**
 * Build 階段產出辨識所需的最小資料：
 *   1. src/data/recognition-catalog.ts          — 角色字典
 *   2. src/data/recognition-psychubes.ts        — 心相 ID 清單
 *   3. src/data/recognition-psychube-details.ts — 心相多語名稱與稀有度
 *   4. public/recognition/insight/insight-{1,2,3}.png — 洞悉比對 Mask（自官方圖示二值化）
 *
 * 資料與規則皆來自本專案自包含的 scripts/ 更新管線與 scripts/data/ 快照，
 * 所有輸出入皆相對於本 repo，build 不依賴 sibling repo。
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import {
  RECOGNITION_NAME_LANGS,
  type RecognitionCharacter,
  type RecognitionNameLang,
  type RecognitionPsychube,
} from "../src/types/recognition-catalog";
import { loadCatalogSource } from "./catalog-source";
import { assertKnownCapabilities, loadCatalogPolicy } from "./catalog-policy";
import { filterRuntimeCharacterSkins } from "./character-assets";
import { effectivePsychubes, loadPsychubeImageInventory } from "./psychube-catalog";
import { parseReleaseOrderSources, recalculateReleaseOrder } from "./recalculate-order";
import {
  indexReleaseOverrides,
  loadReleaseOverrides,
  resolveCharacterRelease,
  resolvePsychubeRelease,
  resolveSkinRelease,
} from "./release-status";
import type { CharacterEntry } from "./types";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const DATA_DIR = path.join(__dirname, "data");
const DEFAULT_SRC_OUT_DIR = path.join(ROOT, "src/data");
const DEFAULT_PUBLIC_DIR = path.join(ROOT, "public");

export const INSIGHT_MASK_LEVELS = [1, 2, 3] as const;
const INSIGHT_INK_LUMINANCE = 128;

export interface BuildRecognitionCatalogOptions {
  srcOutDir?: string;
  publicDir?: string;
  /** 只重算字典、不依賴素材過濾也不產 Mask（供無素材環境的 fixture 測試使用）。 */
  skipPublicAssets?: boolean;
}

export interface RecognitionSource {
  characters: RecognitionCharacter[];
  psychubeIds: string[];
  psychubes: RecognitionPsychube[];
}

export interface BuildRecognitionCatalogSummary {
  characterCount: number;
  variantCount: number;
  psychubeCount: number;
  masks: string[];
  assetCheck: "verified" | "skipped";
}

function aliasNames(names: Partial<Record<RecognitionNameLang, string>>): string[] {
  const seen = new Set<string>();
  const aliases: string[] = [];
  for (const lang of RECOGNITION_NAME_LANGS) {
    const raw = names[lang];
    const name = typeof raw === "string" ? raw.trim() : "";
    if (!name || seen.has(name)) continue;
    seen.add(name);
    aliases.push(name);
  }
  return aliases;
}

function maxInsightOf(entry: CharacterEntry): 2 | 3 {
  if (entry.maxInsight !== 2 && entry.maxInsight !== 3)
    throw new Error(
      "maxInsight must be 2 or 3 (upstream value): " +
        entry.baseId +
        " -> " +
        String(entry.maxInsight),
    );
  return entry.maxInsight;
}

function loadInstalledAssetIds(dir: string): Set<string> {
  if (!existsSync(dir)) return new Set();
  return new Set(
    readdirSync(dir)
      .filter((file) => file.endsWith(".webp"))
      .map((file) => file.slice(0, -".webp".length)),
  );
}

export function composeRecognitionSource(
  options: { publicDir?: string; skipAssetFilter?: boolean } = {},
): RecognitionSource {
  const publicDir = options.publicDir ?? DEFAULT_PUBLIC_DIR;
  const source = loadCatalogSource();
  const overrides = loadReleaseOverrides(path.join(DATA_DIR, "released-overrides.json"));
  const policy = loadCatalogPolicy(path.join(DATA_DIR, "catalog-policy.json"));
  assertKnownCapabilities(
    policy,
    new Set(source.characters.map((entry) => entry.baseId)),
    new Set(source.psychubes.map((entry) => entry.id)),
  );
  const index = indexReleaseOverrides(overrides, {
    characters: new Set(source.characters.map((entry) => entry.baseId)),
    skins: new Set(
      source.characters.flatMap((entry) =>
        entry.skins.filter((skin) => skin.type === "skin").map((skin) => skin.id),
      ),
    ),
    psychubes: new Set(source.psychubes.map((entry) => entry.id)),
  });

  const installedCharAssets = options.skipAssetFilter
    ? null
    : loadInstalledAssetIds(path.join(publicDir, "assets/characters"));

  const entries: CharacterEntry[] = source.characters.flatMap(
    ({ glReleased, skins, defaultVariant, ...entry }) => {
      const runtimeSkins = installedCharAssets
        ? filterRuntimeCharacterSkins(skins, installedCharAssets)
        : skins;
      if (!runtimeSkins) {
        console.warn(
          `  warning: Character ${entry.baseId} stays out of runtime until its initial/insight images are installed`,
        );
        return [];
      }
      return [
        {
          ...entry,
          releaseOrder: 0,
          released: resolveCharacterRelease(
            glReleased,
            index.characters.get(entry.baseId)?.isReleased,
          ),
          skins: runtimeSkins.map((skin) => {
            const glPresent = skin.type === "skin" ? skin.glPresent : undefined;
            const { glPresent: _pipelineOnly, ...runtimeSkin } = skin as typeof skin & {
              glPresent?: boolean;
            };
            return {
              ...runtimeSkin,
              released: resolveSkinRelease(
                skin.type,
                glPresent,
                index.skins.get(skin.id)?.isReleased,
              ),
            };
          }),
          defaultVariant,
        },
      ];
    },
  );

  const ordered = recalculateReleaseOrder(
    entries,
    parseReleaseOrderSources(
      JSON.parse(readFileSync(path.join(DATA_DIR, "release-order.json"), "utf-8")),
    ),
  );

  const characters: RecognitionCharacter[] = ordered.map((entry) => {
    const unreleasedVariants = entry.skins
      .filter((skin) => skin.released === false)
      .map((skin) => skin.id);
    return {
      id: entry.baseId,
      rosterId: entry.baseId + "01",
      names: aliasNames(entry.names),
      displayNames: entry.names,
      released: entry.released,
      rarity: entry.rarity,
      maxInsight: maxInsightOf(entry),
      defaultVariant: entry.defaultVariant,
      variants: entry.skins.map((skin) => skin.id),
      ...(unreleasedVariants.length > 0 ? { unreleasedVariants } : {}),
    };
  });

  const imageIds = new Set(Object.keys(loadPsychubeImageInventory().images));
  const effectiveSourcePsychubes = effectivePsychubes(source.psychubes, imageIds);

  const psychubes: RecognitionPsychube[] = effectiveSourcePsychubes.map(
    ({ glPresent, ...entry }) => ({
      id: entry.id,
      names: entry.names,
      rarity: entry.rarity ?? null,
      released: resolvePsychubeRelease(
        glPresent,
        index.psychubes.get(entry.id)?.isReleased,
      ),
    }),
  );
  const psychubeIds = psychubes.map((entry) => entry.id);
  return { characters, psychubeIds, psychubes };
}

export function writeRecognitionCatalog(source: RecognitionSource, srcOutDir: string): void {
  mkdirSync(srcOutDir, { recursive: true });
  writeFileSync(
    path.join(srcOutDir, "recognition-catalog.ts"),
    "// Generated by scripts/build-recognition-catalog.ts — 辨識用最小角色字典\n" +
      'import type { RecognitionCharacter } from "../types/recognition-catalog";\n\n' +
      "export const recognitionCharacters: RecognitionCharacter[] = " +
      JSON.stringify(source.characters, null, 2) +
      ";\n",
  );
  writeFileSync(
    path.join(srcOutDir, "recognition-psychubes.ts"),
    "// Generated by scripts/build-recognition-catalog.ts — 心相 ID 清單\n" +
      "export const recognitionPsychubeIds: string[] = " +
      JSON.stringify(source.psychubeIds, null, 2) +
      ";\n",
  );
  writeFileSync(
    path.join(srcOutDir, "recognition-psychube-details.ts"),
    "// Generated by scripts/build-recognition-catalog.ts — 心相多語名稱與稀有度\n" +
      'import type { RecognitionPsychube } from "../types/recognition-catalog";\n\n' +
      "export const recognitionPsychubes: RecognitionPsychube[] = " +
      JSON.stringify(source.psychubes, null, 2) +
      ";\n",
  );
}

function assetIds(dir: string): string[] {
  return readdirSync(dir)
    .filter((file) => file.endsWith(".webp"))
    .map((file) => path.basename(file, ".webp"));
}

function assertAssetCoverage(
  label: string,
  dir: string,
  requiredIds: string[],
  allowedIds: string[] = requiredIds,
): void {
  const allowed = new Set(allowedIds);
  const actual = new Set(assetIds(dir));
  const missing = requiredIds.filter((id) => !actual.has(id));
  const unexpected = [...actual].filter((id) => !allowed.has(id));
  if (missing.length || unexpected.length)
    throw new Error(
      label +
        "素材與字典不一致：缺 " +
        missing.length +
        "（" +
        missing.slice(0, 5).join(",") +
        "）；多餘 " +
        unexpected.length +
        "（" +
        unexpected.slice(0, 5).join(",") +
        "）",
    );
}

export const CHARACTER_ASSET_MIN_SIZE = 136;
export const CHARACTER_ASSET_MAX_SIZE = 144;

export async function verifyCharacterAssetSizes(publicDir: string): Promise<string[]> {
  const dir = path.join(publicDir, "assets/characters");
  const offStandard: string[] = [];
  for (const id of assetIds(dir)) {
    const { width, height } = await sharp(path.join(dir, id + ".webp")).metadata();
    if (width !== height)
      throw new Error("角色頭像必須是方圖：" + id + " -> " + width + "x" + height);
    if (!width || width < CHARACTER_ASSET_MIN_SIZE || width > CHARACTER_ASSET_MAX_SIZE)
      throw new Error(
        `角色頭像尺寸超出 ${CHARACTER_ASSET_MIN_SIZE}-${CHARACTER_ASSET_MAX_SIZE} 範圍：${id} -> ${width}x${height}`,
      );
    if (width !== CHARACTER_ASSET_MIN_SIZE) offStandard.push(id + ":" + width);
  }
  return offStandard;
}

export function verifyAssetCoverage(
  publicDir: string,
  source: Pick<RecognitionSource, "characters" | "psychubeIds">,
): void {
  const catalogSource = loadCatalogSource();
  const allowedCharVariants = catalogSource.characters.flatMap((entry) =>
    entry.skins.map((skin) => skin.id),
  );
  assertAssetCoverage(
    "角色頭像",
    path.join(publicDir, "assets/characters"),
    source.characters.flatMap((entry) => entry.variants),
    allowedCharVariants,
  );
  assertAssetCoverage(
    "心相小圖",
    path.join(publicDir, "assets/psychubes"),
    source.psychubeIds,
  );
}

interface MaskPixels {
  pixels: Buffer;
  width: number;
  height: number;
}

export async function readMaskPixels(file: string): Promise<MaskPixels> {
  const { data, info } = await sharp(file)
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  if (info.channels !== 1) throw new Error("Mask must be single-channel: " + file);
  return { pixels: data, width: info.width, height: info.height };
}

export async function generateInsightMasks(publicDir: string): Promise<string[]> {
  const outDir = path.join(publicDir, "recognition/insight");
  mkdirSync(outDir, { recursive: true });
  const written: string[] = [];
  for (const level of INSIGHT_MASK_LEVELS) {
    const iconFile = path.join(publicDir, "assets/ui/insight-" + level + ".webp");
    const outFile = path.join(outDir, "insight-" + level + ".png");
    const { data, info } = await sharp(iconFile)
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    if (info.channels !== 4) throw new Error("Expected RGBA insight icon: " + iconFile);
    const mask = Buffer.alloc(info.width * info.height);
    for (let offset = 0, pixel = 0; offset < data.length; offset += 4, pixel += 1) {
      const luminance =
        0.2126 * data[offset] + 0.7152 * data[offset + 1] + 0.0722 * data[offset + 2];
      mask[pixel] = data[offset + 3] > 0 && luminance >= INSIGHT_INK_LUMINANCE ? 255 : 0;
    }
    await sharp(mask, { raw: { width: info.width, height: info.height, channels: 1 } })
      .png({ compressionLevel: 9 })
      .toFile(outFile);
    const check = await readMaskPixels(outFile);
    if (check.pixels.some((value) => value !== 0 && value !== 255))
      throw new Error("Insight mask is not binary: " + outFile);
    if (!check.pixels.some((value) => value === 255))
      throw new Error("Insight mask has no ink pixels: " + outFile);
    written.push(path.relative(ROOT, outFile));
  }
  return written;
}

function parseArgs(argv: string[]): BuildRecognitionCatalogOptions {
  const options: BuildRecognitionCatalogOptions = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--src-out") options.srcOutDir = path.resolve(argv[(index += 1)] ?? "");
    else if (arg === "--public") options.publicDir = path.resolve(argv[(index += 1)] ?? "");
    else if (arg === "--skip-public-assets") options.skipPublicAssets = true;
    else throw new Error("Unknown argument: " + arg);
  }
  return options;
}

export async function buildRecognitionCatalog(
  options: BuildRecognitionCatalogOptions = {},
): Promise<BuildRecognitionCatalogSummary> {
  const srcOutDir = options.srcOutDir ?? DEFAULT_SRC_OUT_DIR;
  const publicDir = options.publicDir ?? DEFAULT_PUBLIC_DIR;
  const source = composeRecognitionSource({
    publicDir,
    skipAssetFilter: Boolean(options.skipPublicAssets),
  });
  writeRecognitionCatalog(source, srcOutDir);
  const variantCount = source.characters.reduce(
    (total, entry) => total + entry.variants.length,
    0,
  );
  console.log(
    "角色字典：" +
      source.characters.length +
      " 名（variant " +
      variantCount +
      "）；心相：" +
      source.psychubeIds.length,
  );
  if (options.skipPublicAssets)
    return {
      characterCount: source.characters.length,
      variantCount,
      psychubeCount: source.psychubeIds.length,
      masks: [],
      assetCheck: "skipped",
    };
  verifyAssetCoverage(publicDir, source);
  const offStandard = await verifyCharacterAssetSizes(publicDir);
  const masks = await generateInsightMasks(publicDir);
  console.log(
    "素材覆蓋一致（非 136 標準尺寸：" +
      (offStandard.length ? offStandard.join("、") : "無") +
      "）；洞悉 Mask：" +
      masks.join("、"),
  );
  return {
    characterCount: source.characters.length,
    variantCount,
    psychubeCount: source.psychubeIds.length,
    masks,
    assetCheck: "verified",
  };
}

function isMainModule(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(entry) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
}

if (isMainModule()) await buildRecognitionCatalog(parseArgs(process.argv.slice(2)));
