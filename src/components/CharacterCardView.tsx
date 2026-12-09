import { AssetIcon } from "./AssetIcon";
import { InsightGlyph } from "./InsightGlyph";
import { PortrayBadge } from "./PortrayBadge";

/** 唯讀展示 adapter 的資料欄位：本工具辨識的四欄（spec §2）。 */
export interface CharacterCardViewProps {
  name: string;
  /** 顯示用 variant ID（皮膚辨識結果；未定案時由呼叫端傳 defaultVariant）。 */
  variantId: string;
  level: number;
  insight: number;
  portray: number;
}

/**
 * 唯讀展示 adapter：以 Fleet CharacterCard 的 markup 與樣式為基礎做最小裁剪（spec §7.2）。
 * 裁剪掉的：頭像按鈕／編輯入口／皮膚與移除按鈕（Fleet 原元件無唯讀模式），
 * 以及共鳴格（Resonance）——本工具不辨識共鳴，卡片不渲染。
 */
export function CharacterCardView({
  name,
  variantId,
  level,
  insight,
  portray,
}: CharacterCardViewProps): React.JSX.Element {
  return (
    <article className="char-card char-card--owned">
      <div className="char-card__portrait">
        <AssetIcon kind="character" id={variantId} alt={name} />
        <div className="portrait-portray">
          <PortrayBadge portray={portray} className="portrait-portray__badge" />
        </div>
      </div>
      <div className="char-card__name" title={name}>
        {name}
      </div>
      <div className="char-card__level">LV. {level}</div>
      <div className="char-card__meta char-card__meta--single">
        <span className="char-card__meta-item">
          <InsightGlyph insight={insight} />
        </span>
      </div>
    </article>
  );
}
