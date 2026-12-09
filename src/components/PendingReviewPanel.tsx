import { getUiText } from "../i18n/ui";
import type { ScreenshotLanguage } from "../recognition/languages";
import type {
  PendingCharacterCard,
  PendingPsychubeCard,
} from "../recognition/recognizeBatch";
import {
  getCharacterName,
  getPsychubeName,
  isCharacterVisible,
  isPsychubeVisible,
  isVariantVisible,
} from "../utils/catalogHelpers";
import { AssetIcon } from "./AssetIcon";

export interface PendingReviewPanelProps {
  pendingCharacters: readonly PendingCharacterCard[];
  pendingPsychubes: readonly PendingPsychubeCard[];
  lang: ScreenshotLanguage;
  showFutureSight: boolean;
  onResolveCharacter: (tempId: string, charId: string, variantId: string) => void;
  onDismissCharacter: (tempId: string) => void;
  onResolvePsychube: (tempId: string, psychubeId: string) => void;
  onDismissPsychube: (tempId: string) => void;
}

export function PendingReviewPanel({
  pendingCharacters,
  pendingPsychubes,
  lang,
  showFutureSight,
  onResolveCharacter,
  onDismissCharacter,
  onResolvePsychube,
  onDismissPsychube,
}: PendingReviewPanelProps): React.JSX.Element | null {
  const visibleCharCards = pendingCharacters
    .map((card) => ({
      card,
      candidates: card.candidates
        .filter(
          (cand) =>
            isCharacterVisible(cand.charId, showFutureSight) &&
            isVariantVisible(cand.charId, cand.variantId, showFutureSight),
        )
        .slice(0, 4),
    }))
    .filter((entry) => entry.candidates.length > 0);

  const visiblePsyCards = pendingPsychubes
    .map((card) => ({
      card,
      candidates: card.candidates
        .filter((cand) => isPsychubeVisible(cand.value, showFutureSight))
        .slice(0, 4),
    }))
    .filter((entry) => entry.candidates.length > 0);

  const total = visibleCharCards.length + visiblePsyCards.length;
  if (total === 0) return null;

  return (
    <section className="paper pending-panel" aria-label={getUiText(lang, "pendingAria")}>
      <div className="section-header">
        <h2 className="section-title">{getUiText(lang, "pendingTitle", { n: total })}</h2>
        <span className="section-subtitle">{getUiText(lang, "pendingSubtitle")}</span>
      </div>

      <div className="pending-list">
        {visibleCharCards.map(({ card, candidates }) => (
          <div key={card.tempId} className="pending-item">
            {card.evidenceCropUrl && (
              <img
                src={card.evidenceCropUrl}
                alt={getUiText(lang, "pendingCharAlt")}
                className="pending-item__crop"
              />
            )}
            <div className="pending-item__body">
              <div className="pending-item__meta">
                {getUiText(lang, "pendingCharMeta", {
                  insight: card.insight,
                  level: card.level,
                  portray: card.portray,
                })}
              </div>
              <div className="pending-item__candidates">
                {candidates.map((cand) => (
                  <button
                    key={cand.variantId}
                    type="button"
                    className="ds-btn ds-btn--sm pending-cand-btn"
                    onClick={() =>
                      onResolveCharacter(card.tempId, cand.charId, cand.variantId)
                    }
                  >
                    <span className="pending-cand-btn__icon-wrap">
                      <AssetIcon
                        kind="character"
                        id={cand.variantId}
                        alt={getCharacterName(cand.charId, lang)}
                        className="pending-cand-btn__icon"
                      />
                    </span>
                    <span>{getCharacterName(cand.charId, lang)}</span>
                  </button>
                ))}
                <button
                  type="button"
                  className="ds-btn ds-btn--sm ds-btn--ghost"
                  onClick={() => onDismissCharacter(card.tempId)}
                >
                  {getUiText(lang, "skip")}
                </button>
              </div>
            </div>
          </div>
        ))}

        {visiblePsyCards.map(({ card, candidates }) => (
          <div key={card.tempId} className="pending-item">
            {card.evidenceCropUrl && (
              <img
                src={card.evidenceCropUrl}
                alt={getUiText(lang, "pendingPsyAlt")}
                className="pending-item__crop pending-item__crop--square"
              />
            )}
            <div className="pending-item__body">
              <div className="pending-item__meta">
                {getUiText(lang, "pendingPsyMeta", { n: card.amplification })}
              </div>
              <div className="pending-item__candidates">
                {candidates.map((cand) => (
                  <button
                    key={cand.value}
                    type="button"
                    className="ds-btn ds-btn--sm pending-cand-btn"
                    onClick={() => onResolvePsychube(card.tempId, cand.value)}
                  >
                    <span className="pending-cand-btn__icon-wrap">
                      <AssetIcon
                        kind="psychube"
                        id={cand.value}
                        alt={getPsychubeName(cand.value, lang)}
                        className="pending-cand-btn__icon"
                      />
                    </span>
                    <span>{getPsychubeName(cand.value, lang)}</span>
                  </button>
                ))}
                <button
                  type="button"
                  className="ds-btn ds-btn--sm ds-btn--ghost"
                  onClick={() => onDismissPsychube(card.tempId)}
                >
                  {getUiText(lang, "skip")}
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
