# REVERSE: 1999 角色拓印（Box Rubbing）

[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-red.svg)](LICENSE)

[English](README.md) | 繁體中文

上傳 Box 的截圖，自動辨識擁有的角色及心相，並一鍵匯入到 Roster 或 Fleet 專案。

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

## 授權

本專案採用 [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE) 授權。

所有角色與心相素材版權歸屬 Bluepoch Co., Ltd.（深藍互動）。
