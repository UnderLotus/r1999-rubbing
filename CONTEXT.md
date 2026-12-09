# r1999-box-rubbing

《重返未來：1999》角色／心相截圖本機辨識與匯入連結產生器。

## 核心架構（Card-first 視覺辨識）

1. **圖片解碼**（`src/recognition/decodeImage.ts`）：支援 PNG / JPEG / WebP，HEIC 採 native-first、失敗才 lazy 載入 `heic2any`。
2. **頁面判斷與定位**（`detectCards.ts`、`psychubeLocator.ts`、`recognizeBatch.ts`）：
   - 角色頁以 6 欄結構網格定位卡片，自動過濾頂部導覽列幽靈框與底部截斷卡。
   - 心相頁以 6 欄方格＋底部金色等級條定位，並以視覺比對分數自動分辨角色頁／心相頁。
3. **視覺指紋比對**（`visualPack.ts`、`matchPortrait.ts`、`psychubeMatcher.ts`）：
   - 角色＋皮膚：對去背長條立繪指紋（`public/recognition/portraits.{json,bin}`）做 ZNCC + L1 比對，五語通吃且一次輸出 Base ID 與 Variant ID。
   - 心相：對去背心相指紋（`public/recognition/psychubes.{json,bin}`）做灰階＋色度 ZNCC 密集粗搜與精搜。
4. **練度擷取**（`insightMatcher.ts`、`portrayMatcher.ts`、`levelOcr.ts`）：
   - 洞悉（0–3）：官方 I/II/III Mask 微幅對齊亮度＋邊緣 ZNCC，並套用等級上限規則。
   - 塑造（0–5）：卡片底緣 5 格局部對比偵測，區分無條（P0）與亮暗段（P1–P5）。
   - 等級（1–60）與心相增幅（1–5）：單一輕量 `en_PP-OCRv4_rec_mobile.onnx`（WASM 延遲載入），只掃已裁切的小區塊。
5. **分享碼匯出**（`src/codecs/`）：
   - `rosterCodec.ts`：相容 `r1999-roster` v2（`#b=`）
   - `fleetCodec.ts`：相容 `r1999-timekeeper-fleet` v6（`#p=`）

## 領域詞彙

- **Base ID**：官方 4 位角色 ID（如 `3105`），全系統唯一身分鍵；不以角色名稱作 key。
- **Variant ID**：外觀／皮膚 ID（如 `310504`）；預設皮膚為 `{Base ID}01`。
- **Psychube ID**：官方心相 ID（如 `1565`），搭配增幅 `1–5`。
