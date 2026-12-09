# REVERSE: 1999 角色拓印（Box Rubbing）

純前端靜態網頁工具：上傳《重返未來：1999》角色／心相列表截圖，於瀏覽器本機辨識角色、外觀（皮膚）、洞悉、等級、塑造與心相增幅，經快速核對後產生一鍵匯入連結：

- **R1999 Roster**（`#b=` v2）：持有角色、塑造、外觀
- **Timekeeper Fleet**（`#p=` v6）：角色、洞悉、等級、塑造、外觀、心相與增幅

圖片與辨識過程完全於瀏覽器本機執行，不需後端伺服器或外部 API Key，中／繁／英／日／韓截圖皆自動識別。

## 開發指令

```bash
npm install
npm run dev        # 本機開發伺服器
npm run typecheck  # TypeScript 檢查
npm test           # 自動化測試（含五語截圖與分享碼 round-trip）
npm run build      # 重建字典並打包靜態站點至 dist/
```

## 更新角色／心相資料

首次執行前建立 Python 虛擬環境（供 Huiji 釋出順序同步使用）：

```bash
python3 -m venv .venv && .venv/bin/pip install -r requirements-huiji.txt
```

之後只需一行指令即可同步最新 GL／CN／名稱／順序／UTTU 資料、頭像與心相素材，並自動重建字典與視覺指紋包：

```bash
npm run sync
```
