/**
 * 圖片解碼服務（spec §4.1）。
 *
 * native-first：先試 createImageBitmap（Safari 17+ 原生支援 HEIC）；失敗且 magic byte 為
 * ISO-BMFF heic/heif brand 時，才 lazy 載入 heic2any（MIT，本機轉 PNG）重試。
 * 批次內無 HEIC 時不載入解碼套件。
 */

/**
 * HEIC/HEIF 的 ISO-BMFF brand 集合：heic/heix 等為 HEIC 系列，mif1/msf1 為 HEIF 容器。
 * 判定用 major brand 或 compatible brands 任一命中（spec §4.1 magic byte 規則）。
 */
const HEIC_BRANDS = new Set([
  'heic',
  'heix',
  'hevc',
  'hevx',
  'heim',
  'heis',
  'hevm',
  'hevs',
  'mif1',
  'msf1',
]);

/**
 * 批次輸入。name 僅用於錯誤回報與進度顯示；同名檔案以呼叫端提供的 id 區分，
 * 結果原樣回傳該 id，呼叫端才能把成功與失敗各自歸位。
 */
export interface ImageInput {
  blob: Blob;
  name: string;
  id?: string;
}

export interface DecodedImage {
  name: string;
  /** 輸入帶來的識別碼，原樣回傳。 */
  id?: string;
  bitmap: ImageBitmap;
  /** 實際解碼路徑：native 或經 heic2any 轉檔。 */
  via: 'native' | 'heic2any';
}

export interface DecodeFailure {
  name: string;
  /** 輸入帶來的識別碼，原樣回傳。 */
  id?: string;
  error: Error;
}

export interface BatchDecodeResult {
  images: DecodedImage[];
  failures: DecodeFailure[];
}

export type CreateBitmap = (blob: Blob) => Promise<ImageBitmap>;
export type HeicConverter = (options: {
  blob: Blob;
  toType: string;
}) => Promise<Blob | Blob[]>;
export type LoadHeicConverter = () => Promise<HeicConverter>;

/** 解碼依賴。預設為瀏覽器原生實作；測試注入替身驗證流程。 */
export interface DecodeDeps {
  createBitmap?: CreateBitmap;
  loadHeicConverter?: LoadHeicConverter;
}

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  let text = '';
  for (let i = 0; i < length; i += 1) {
    const byte = bytes[offset + i];
    if (byte === undefined) return '';
    text += String.fromCharCode(byte);
  }
  return text;
}

/**
 * ISO-BMFF 的 `ftyp` box：size(4) type(4) major_brand(4) minor_version(4) compatible_brands[]。
 * 只在 box size 界定的範圍內讀 brand——後續 box 的 payload 不含 compatible brand。
 * size 為 1 的 64-bit extended size 與宣告長度超過資料長度的截斷輸入一律拒絕
 * （真實 HEIC/HEIF 的 ftyp 皆為 32-bit size）。
 */
export function sniffHeic(bytes: Uint8Array): boolean {
  if (bytes.length < 12) return false;
  if (readAscii(bytes, 4, 4) !== 'ftyp') return false;

  const size = new DataView(bytes.buffer as ArrayBuffer, bytes.byteOffset, bytes.byteLength).getUint32(0);
  if (size === 1 || size < 16 || size > bytes.length) return false;

  if (HEIC_BRANDS.has(readAscii(bytes, 8, 4))) return true;
  for (let offset = 16; offset + 4 <= size; offset += 4) {
    if (HEIC_BRANDS.has(readAscii(bytes, offset, 4))) return true;
  }
  return false;
}

function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

const defaultCreateBitmap: CreateBitmap = (blob) => createImageBitmap(blob);

const defaultLoadHeicConverter: LoadHeicConverter = async () =>
  (await import('heic2any')).default;

/** 解碼單張圖片；native 失敗且內容為 HEIC/HEIF 時才 lazy 載入轉檔套件。 */
export async function decodeImage(
  input: ImageInput,
  deps: DecodeDeps = {},
): Promise<DecodedImage> {
  const createBitmap = deps.createBitmap ?? defaultCreateBitmap;
  const loadHeicConverter = deps.loadHeicConverter ?? defaultLoadHeicConverter;

  try {
    return {
      name: input.name,
      id: input.id,
      bitmap: await createBitmap(input.blob),
      via: 'native',
    };
  } catch (nativeError) {
    const bytes = new Uint8Array(await input.blob.arrayBuffer());
    if (!sniffHeic(bytes)) throw asError(nativeError);

    const convert = await loadHeicConverter();
    const converted = await convert({ blob: input.blob, toType: 'image/png' });
    const png = Array.isArray(converted) ? converted[0] : converted;
    return {
      name: input.name,
      id: input.id,
      bitmap: await createBitmap(png),
      via: 'heic2any',
    };
  }
}

/**
 * 批次解碼：單張失敗只記錄於 failures，不中斷其餘（spec §11.13）。
 * 循序處理，避免多張大圖同時解碼的記憶體尖峰。
 */
export async function decodeImages(
  inputs: readonly ImageInput[],
  deps: DecodeDeps = {},
): Promise<BatchDecodeResult> {
  const images: DecodedImage[] = [];
  const failures: DecodeFailure[] = [];

  for (const input of inputs) {
    try {
      images.push(await decodeImage(input, deps));
    } catch (error) {
      failures.push({ name: input.name, id: input.id, error: asError(error) });
    }
  }

  return { images, failures };
}
