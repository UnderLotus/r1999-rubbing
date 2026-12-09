import { AssetIcon } from "./AssetIcon";
import { InsightGlyph } from "./InsightGlyph";
import { PortrayBadge } from "./PortrayBadge";

/** 唯讀角色卡展示資料（頭像、名稱、等級、洞悉、塑造）。 */
export interface CharacterCardViewProps {
  name: string;
  /** 顯示用 variant ID（未定案時由呼叫端傳 defaultVariant）。 */
  variantId: string;
  level: number;
  insight: number;
  portray: number;
}

/** 唯讀角色卡：不渲染共鳴與卡片內互動鈕，由外層點擊開啟編輯視窗。 */
export function CharacterCardView({
  name,
  variantId,
  level,
  insight,
  portray,
}: CharacterCardViewProps): React.JSX.Element {
  return (
    <div className="char-card char-card--owned">
      <div className="char-card__portrait">
        <AssetIcon kind="character" id={variantId} alt="" />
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
    </div>
  );
}
