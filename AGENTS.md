# r1999-box-rubbing

- 領域與架構說明見 `CONTEXT.md`，UI 設計規範見 `docs/DESIGN.md`。
- 本專案必須保持 100% 自包含（不得在執行期或建置期依賴 sibling repo 路徑，也不依賴外部 API Key）。
- 辨識管線採 Card-first 視覺比對（角色／心相）＋局部輕量 ONNX 數字辨識（等級／增幅）。
- 變更後請執行 `npm run typecheck && npm test && npm run build` 驗證。
