import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CharacterCardView, type CharacterCardViewProps } from "../src/components/CharacterCardView";
import { REPO_ROOT } from "./helpers/recognition-catalog-build";

const fixedCharacterCards: CharacterCardViewProps[] = [
  { name: "槲寄生", variantId: "300301", level: 1, insight: 0, portray: 0 },
  { name: "十四行詩", variantId: "302304", level: 50, insight: 2, portray: 5 },
  { name: "紙信圈兒", variantId: "310504", level: 60, insight: 3, portray: 3 },
  { name: "6", variantId: "307905", level: 60, insight: 3, portray: 2 },
];

const html = renderToStaticMarkup(
  createElement(
    "div",
    { className: "pool-grid" },
    ...fixedCharacterCards.map((card, index) =>
      createElement(CharacterCardView, { key: index, ...card }),
    ),
  ),
);

const occurrences = (pattern: RegExp): number => html.match(pattern)?.length ?? 0;

test("character-card-view: 四張卡皆渲染頭像、名稱、等級、洞悉與塑造標記", () => {
  assert.equal(
    occurrences(/class="char-card char-card--owned"/g),
    fixedCharacterCards.length,
    "卡片數應等於固定資料筆數",
  );
  for (const card of fixedCharacterCards) {
    assert.ok(
      html.includes(`src="/assets/characters/${card.variantId}.webp"`),
      `${card.name} 應渲染 ${card.variantId} 頭像`,
    );
    assert.ok(
      html.includes(`title="${card.name}"`),
      `${card.name} 應渲染名稱`,
    );
    assert.ok(
      html.includes(`LV. ${card.level}`),
      `${card.name} 應渲染等級`,
    );
  }
  assert.equal(occurrences(/class="insight-glyph/g), fixedCharacterCards.length);
  assert.equal(
    occurrences(/portray-badge__segment/g),
    fixedCharacterCards.filter((card) => card.portray > 0).length * 5,
    "塑造大於 0 的卡片應渲染五格塑造光標",
  );
  assert.equal(
    occurrences(/portray-badge__segment is-lit/g),
    fixedCharacterCards.reduce((sum, card) => sum + card.portray, 0),
    "亮起數等於塑造值",
  );
});

test("character-card-view: 洞悉 0 保留空盒位、洞悉大於 0 使用官方圖示", () => {
  const zeroInsight = fixedCharacterCards.filter((card) => card.insight === 0);
  assert.equal(occurrences(/insight-glyph--zero/g), zeroInsight.length);
  for (const card of fixedCharacterCards.filter((item) => item.insight > 0)) {
    assert.ok(
      html.includes(`insight-glyph--level-${card.insight}`),
      `${card.name} 洞悉 ${card.insight} 應帶階級 class`,
    );
    assert.ok(
      html.includes(`/assets/ui/insight-${card.insight}.webp`),
      `${card.name} 應使用官方洞悉圖示`,
    );
  }
});

test("character-card-view: 不渲染共鳴、心相與隊伍，且無互動入口", () => {
  assert.equal(occurrences(/resonance/gi), 0, "不得出現共鳴相關 markup");
  assert.equal(occurrences(/psychube/gi), 0, "不得出現心相相關 markup");
  assert.equal(occurrences(/共鳴|心相|隊伍/g), 0, "不得出現非本次提取資訊的文字");
  assert.equal(occurrences(/<button/g), 0, "唯讀 adapter 不得渲染互動按鈕");
  assert.equal(occurrences(/char-card__skin-btn|char-card__remove/g), 0);
});

test("character-card-view: 固定資料引用的素材確實存在", () => {
  for (const card of fixedCharacterCards) {
    assert.ok(
      existsSync(
        path.join(REPO_ROOT, "public/assets/characters", `${card.variantId}.webp`),
      ),
      `${card.variantId} 頭像素材應存在`,
    );
    if (card.insight > 0) {
      assert.ok(
        existsSync(
          path.join(REPO_ROOT, "public/assets/ui", `insight-${card.insight}.webp`),
        ),
        `洞悉 ${card.insight} 官方圖示應存在`,
      );
    }
  }
});
