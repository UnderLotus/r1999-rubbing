import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import {
  decodeImage,
  decodeImages,
  sniffHeic,
  type CreateBitmap,
  type DecodeDeps,
  type ImageInput,
  type LoadHeicConverter,
} from "../src/recognition/decodeImage";
import { REPO_ROOT } from "./helpers/recognition-catalog-build";

const bytesOf = (...segments: string[]): Uint8Array<ArrayBuffer> => {
  const file = readFileSync(path.join(REPO_ROOT, ...segments));
  const bytes = new Uint8Array(new ArrayBuffer(file.byteLength));
  bytes.set(file);
  return bytes;
};

const blobOf = (...segments: string[]): Blob => new Blob([bytesOf(...segments)]);

const inputOf = (name: string, blob: Blob): ImageInput => ({ blob, name });

const BITMAP = { width: 8, height: 8 } as unknown as ImageBitmap;

const nativeOk: CreateBitmap = async () => BITMAP;

/** 產生 ISO-BMFF `ftyp` box：major brand + compatible brands（minor_version 為 0）。 */
function ftypBox(major: string, ...compatible: string[]): Uint8Array {
  const bytes = new Uint8Array(16 + compatible.length * 4);
  new DataView(bytes.buffer).setUint32(0, bytes.length);
  const write = (text: string, offset: number): void => {
    bytes.set([...text].map((char) => char.charCodeAt(0)), offset);
  };
  write("ftyp", 4);
  write(major, 8);
  compatible.forEach((brand, index) => write(brand, 16 + index * 4));
  return bytes;
}

test("decode-image: 輸入識別碼原樣回傳（成功與失敗皆同）", async () => {
  const ok = await decodeImage(
    { ...inputOf("same.png", blobOf("public/assets/characters/310501.webp")), id: "1:0" },
    { createBitmap: nativeOk },
  );
  assert.equal(ok.id, "1:0", "成功結果須帶回識別碼，呼叫端才能與同名檔案對位");

  const failed = await decodeImages(
    [
      { ...inputOf("same.png", blobOf("public/assets/characters/310501.webp")), id: "1:1" },
      { ...inputOf("same.png", blobOf("public/assets/characters/310501.webp")), id: "1:2" },
    ],
    {
      createBitmap: async () => {
        throw new Error("解碼失敗");
      },
    },
  );
  assert.deepEqual(
    failed.failures.map((failure) => failure.id),
    ["1:1", "1:2"],
    "失敗項目各自帶回識別碼，同名檔案不共用",
  );
});

const JPEG_HEADER_BYTES = new Uint8Array([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01,
]);

test("decode-image: sniffHeic 以 ftyp brand 判定真實檔案（HEIC 為真，PNG/JPEG/WebP 為假）", () => {
  assert.equal(sniffHeic(bytesOf("docs/demo_photo/char/mobile_tw/IMG_6667.HEIC")), true);
  assert.equal(sniffHeic(bytesOf("tests/fixtures/psychube/IMG_6690.png")), false);
  assert.equal(sniffHeic(JPEG_HEADER_BYTES), false);
  assert.equal(sniffHeic(bytesOf("public/assets/characters/310501.webp")), false);
});

test("decode-image: sniffHeic 接受 compatible brand 命中、拒絕非 HEIF 與過短輸入", () => {
  assert.equal(sniffHeic(ftypBox("heic")), true, "major brand 為 heic");
  assert.equal(sniffHeic(ftypBox("mp42", "isom", "heic")), true, "compatible brand 為 heic");
  assert.equal(sniffHeic(ftypBox("mp42", "isom")), false, "非 HEIF container");
  assert.equal(sniffHeic(new Uint8Array([0, 0, 0, 1])), false, "長度不足");
});

/** 由 hex 字串建立位元組，用於建構跨 box 邊界的反例輸入。 */
function hexBytes(hex: string): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(new ArrayBuffer(hex.length / 2));
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

/** ftyp(mp42, 16 bytes) + free box，其 payload 為 "heic"——後續 box 的 payload 不是 compatible brand。 */
const FTYP_THEN_FREE_HEIC =
  "00000010667479706d703432000000000000000c6672656568656963";

test("decode-image: sniffHeic 不越出 ftyp box 範圍（後續 box payload 的 heic 字串不得誤判）", () => {
  const bytes = hexBytes(FTYP_THEN_FREE_HEIC);
  assert.equal(new TextDecoder().decode(bytes.slice(24, 28)), "heic", "fixture：跨 box payload 確實是 heic 字串");
  assert.equal(sniffHeic(bytes), false, "compatible brand 只能在 ftyp box 內");
});

test("decode-image: sniffHeic 拒絕截斷與 extended size 的 ftyp", () => {
  const truncated = ftypBox("heic");
  new DataView(truncated.buffer).setUint32(0, truncated.length + 8);
  assert.equal(sniffHeic(truncated), false, "宣告 size 超過資料長度");

  const extended = ftypBox("heic");
  new DataView(extended.buffer).setUint32(0, 1);
  assert.equal(sniffHeic(extended), false, "size==1 的 64-bit extended size");

  const tooSmall = ftypBox("heic");
  new DataView(tooSmall.buffer).setUint32(0, 12);
  assert.equal(sniffHeic(tooSmall), false, "size 小於 ftyp 標頭最小長度");
});

test("decode-image: 跨 box 誤判反例——native 失敗且非 HEIC 時不載入轉檔套件", async () => {
  let loads = 0;
  const deps: DecodeDeps = {
    createBitmap: async () => {
      throw new Error("native 無法解碼");
    },
    loadHeicConverter: async () => {
      loads += 1;
      return async () => new Blob();
    },
  };

  await assert.rejects(
    decodeImage(inputOf("fake.heic", new Blob([hexBytes(FTYP_THEN_FREE_HEIC)])), deps),
    /native 無法解碼/,
  );
  assert.equal(loads, 0, "後續 box payload 命中不得觸發解碼套件載入");
});

test("decode-image: native 解碼成功時不載入轉檔套件", async () => {
  let loads = 0;
  const deps: DecodeDeps = {
    createBitmap: nativeOk,
    loadHeicConverter: async () => {
      loads += 1;
      throw new Error("不應被呼叫");
    },
  };

  const decoded = await decodeImage(inputOf("a.png", blobOf("tests/fixtures/psychube/IMG_6690.png")), deps);

  assert.equal(decoded.via, "native");
  assert.equal(decoded.bitmap, BITMAP);
  assert.equal(loads, 0);
});

test("decode-image: HEIC native 失敗才 lazy 載入 heic2any，轉 PNG 後重解", async () => {
  const produced: Blob[] = [];
  const converterCalls: Array<{ blob: Blob; toType: string }> = [];
  const converter = async (options: { blob: Blob; toType: string }): Promise<Blob> => {
    converterCalls.push(options);
    const png = new Blob(["converted"]);
    produced.push(png);
    return png;
  };
  let loads = 0;
  const createBitmap: CreateBitmap = async (blob) => {
    if (blob === produced[0]) return BITMAP;
    throw new Error("native 無法解 HEIC");
  };
  const deps: DecodeDeps = {
    createBitmap,
    loadHeicConverter: async () => {
      loads += 1;
      return converter;
    },
  };

  const decoded = await decodeImage(inputOf("b.heic", blobOf("docs/demo_photo/char/mobile_tw/IMG_6667.HEIC")), deps);

  assert.equal(loads, 1);
  assert.equal(converterCalls.length, 1);
  assert.equal(converterCalls[0]?.toType, "image/png");
  assert.equal(decoded.via, "heic2any");
  assert.equal(decoded.bitmap, BITMAP);
});

test("decode-image: 非 HEIC 且 native 失敗時丟出錯誤，不載入轉檔套件", async () => {
  let loads = 0;
  const nativeError = new Error("unrecognized image format");
  const deps: DecodeDeps = {
    createBitmap: async () => {
      throw nativeError;
    },
    loadHeicConverter: async () => {
      loads += 1;
      return async () => new Blob();
    },
  };

  await assert.rejects(
    decodeImage(inputOf("broken.png", new Blob([new Uint8Array([0, 1, 2, 3])])), deps),
    /unrecognized image format/,
  );
  assert.equal(loads, 0);
});

test("decode-image: 批次單張損壞只記錄失敗，不中斷其餘且保留順序", async () => {
  const converter: LoadHeicConverter = async () => async () => new Blob(["converted"]);
  const deps: DecodeDeps = {
    createBitmap: async (blob) => {
      if (await blob.text() === "broken") throw new Error("decode failed");
      return BITMAP;
    },
    loadHeicConverter: converter,
  };
  const healthy = (name: string, body: string): ImageInput => inputOf(name, new Blob([body]));

  const result = await decodeImages(
    [
      healthy("first.png", "healthy"),
      healthy("broken.png", "broken"),
      healthy("last.png", "healthy"),
    ],
    deps,
  );

  assert.deepEqual(result.images.map((image) => image.name), ["first.png", "last.png"]);
  assert.equal(result.failures.length, 1);
  assert.equal(result.failures[0]?.name, "broken.png");
  assert.match(result.failures[0]?.error.message ?? "", /decode failed/);
});

test("decode-image: 批次無 HEIC 不載入轉檔套件；含 HEIC 才載入", async () => {
  let loads = 0;
  const deps: DecodeDeps = {
    createBitmap: nativeOk,
    loadHeicConverter: async () => {
      loads += 1;
      return async () => new Blob(["converted"]);
    },
  };

  await decodeImages(
    [
      inputOf("a.png", blobOf("tests/fixtures/psychube/IMG_6690.png")),
      inputOf("b.webp", blobOf("public/assets/characters/310501.webp")),
    ],
    deps,
  );
  assert.equal(loads, 0, "無 HEIC 的批次不得載入解碼套件");

  await decodeImages([inputOf("c.heic", blobOf("docs/demo_photo/char/mobile_tw/IMG_6667.HEIC"))], {
    createBitmap: async () => {
      throw new Error("native 無法解 HEIC");
    },
    loadHeicConverter: deps.loadHeicConverter,
  });
  assert.equal(loads, 1, "HEIC 失敗後才載入一次解碼套件");
});
