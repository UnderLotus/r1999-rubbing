import { useMemo, useRef, useState } from "react";
import { recognitionCharacters } from "../data/recognition-catalog";
import { getUiText } from "../i18n/ui";
import type { InsightValue } from "../recognition/insightMatcher";
import type { ScreenshotLanguage } from "../recognition/languages";
import type { PortrayValue } from "../recognition/portrayMatcher";
import type { RecognizedCharacterItem } from "../recognition/recognizeBatch";
import {
  characterById,
  clampLevelForInsight,
  getCharacterName,
  getVisibleVariants,
  LEVEL_CAPS,
  resolveVisibleVariant,
} from "../utils/catalogHelpers";
import { useModalDialog } from "../utils/useModalDialog";
import { AssetIcon } from "./AssetIcon";
import { InsightGlyph } from "./InsightGlyph";

export interface CharacterEditorModalProps {
  item: RecognizedCharacterItem | null;
  lang: ScreenshotLanguage;
  showFutureSight: boolean;
  onSave: (updated: RecognizedCharacterItem, previousId: string | null) => void;
  onDelete?: (id: string) => void;
  onClose: () => void;
}

export function CharacterEditorModal({
  item,
  lang,
  showFutureSight,
  onSave,
  onDelete,
  onClose,
}: CharacterEditorModalProps): React.JSX.Element {
  const [charId, setCharId] = useState<string>(item?.id ?? "");
  const [search, setSearch] = useState<string>("");
  const [variant, setVariant] = useState<string | null>(
    item ? item.variant : null,
  );
  const [skinPickerOpen, setSkinPickerOpen] = useState(false);
  const [insight, setInsight] = useState<InsightValue>(item?.insight ?? 3);
  const [level, setLevel] = useState<number>(item?.level ?? 60);
  const [portray, setPortray] = useState<PortrayValue>(item?.portray ?? 0);
  const dialogRef = useRef<HTMLDivElement | null>(null);

  useModalDialog(dialogRef, true, onClose);

  const currentDef = charId ? characterById.get(charId) : undefined;
  const maxInsight = currentDef?.maxInsight ?? 3;
  const levelCap = LEVEL_CAPS[insight];

  const availableChars = useMemo(
    () =>
      recognitionCharacters.filter(
        (c) => showFutureSight || c.released !== false || c.id === item?.id,
      ),
    [showFutureSight, item?.id],
  );

  const filteredChars = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return availableChars;
    return availableChars.filter(
      (c) =>
        c.names.some((n) => n.toLowerCase().includes(q)) ||
        getCharacterName(c.id, lang).toLowerCase().includes(q),
    );
  }, [availableChars, search, lang]);

  function handleSelectChar(nextId: string): void {
    if (!nextId) return;
    const nextDef = characterById.get(nextId);
    if (!nextDef) return;
    setCharId(nextId);
    setVariant(null);
    setSkinPickerOpen(false);
    const nextInsight = Math.min(nextDef.maxInsight, insight) as InsightValue;
    setInsight(nextInsight);
    setLevel((lv) => clampLevelForInsight(lv, nextInsight));
  }

  function handleInsightChange(nextInsight: InsightValue): void {
    const clamped = Math.min(maxInsight, nextInsight) as InsightValue;
    setInsight(clamped);
    setLevel((lv) => clampLevelForInsight(lv, clamped));
  }

  function stepLevel(delta: number): void {
    setLevel((lv) => clampLevelForInsight(lv + delta, insight));
  }

  function handleSubmit(): void {
    if (!charId || !currentDef) return;
    const cleanInsight = Math.min(maxInsight, insight) as InsightValue;
    const cleanLevel = clampLevelForInsight(level, cleanInsight);
    const cleanVariant =
      variant && variant !== currentDef.defaultVariant && currentDef.variants.includes(variant)
        ? variant
        : null;

    onSave(
      {
        id: charId,
        insight: cleanInsight,
        level: cleanLevel,
        portray,
        variant: cleanVariant,
        needsReview: false,
        reviewReasons: [],
        confidence: {
          character: 1,
          variant: 1,
          insight: 1,
          level: 1,
          portray: 1,
        },
        portraitCandidates: item?.portraitCandidates ?? [],
        evidenceCropUrl: item?.evidenceCropUrl ?? null,
        sourceFiles: item?.sourceFiles ?? [],
      },
      item?.id ?? null,
    );
  }

  const presetLevels = [1, 30, 40, 50, 60].filter((lv) => lv <= levelCap);
  const visibleVariants = currentDef ? getVisibleVariants(currentDef.id, showFutureSight) : [];
  const previewVariantId = currentDef
    ? resolveVisibleVariant(currentDef.id, variant, showFutureSight)
    : null;
  const charInFiltered = filteredChars.some((c) => c.id === charId);
  const isDefaultSelected =
    variant === null || (currentDef !== undefined && variant === currentDef.defaultVariant);

  return (
    <div
      className="modal-backdrop"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="paper modal-card"
        role="dialog"
        aria-modal="true"
        aria-label={item ? getUiText(lang, "charModalAria") : getUiText(lang, "addCharacter")}
        tabIndex={-1}
      >
        <div className="modal-card__header">
          <h2 className="modal-card__title">
            {currentDef ? getCharacterName(currentDef.id, lang) : getUiText(lang, "addCharacter")}
          </h2>
          <button
            type="button"
            className="ds-btn ds-btn--sm ds-btn--ghost"
            aria-label={getUiText(lang, "close")}
            onClick={onClose}
          >
            ×
          </button>
        </div>

        <div className="modal-card__body">
          <div className="editor-preview-row">
            {currentDef && previewVariantId ? (
              <div className="editor-preview-box">
                <AssetIcon
                  kind="character"
                  id={previewVariantId}
                  alt={getCharacterName(currentDef.id, lang)}
                />
              </div>
            ) : (
              <div className="editor-preview-box editor-preview-box--empty" aria-hidden="true">
                ?
              </div>
            )}
            {item?.evidenceCropUrl && (
              <img
                src={item.evidenceCropUrl}
                alt={getUiText(lang, "evidenceCropAlt")}
                className="editor-evidence-img"
              />
            )}
          </div>

          <div className="editor-section">
            <label className="editor-label" htmlFor="char-search-input">
              {getUiText(lang, "characterLabel")}
            </label>
            <input
              id="char-search-input"
              type="text"
              className="editor-input"
              placeholder={getUiText(lang, "searchCharacter")}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <select
              className="editor-select"
              aria-label={getUiText(lang, "characterLabel")}
              value={charInFiltered ? charId : ""}
              onChange={(e) => handleSelectChar(e.target.value)}
            >
              {filteredChars.length === 0 ? (
                <option value="" disabled>
                  {getUiText(lang, "noMatchCharacter")}
                </option>
              ) : (
                <>
                  {!charInFiltered && (
                    <option value="" disabled>
                      {getUiText(lang, "selectCharacterPlaceholder")}
                    </option>
                  )}
                  {filteredChars.map((c) => (
                    <option key={c.id} value={c.id}>
                      {getCharacterName(c.id, lang)}
                    </option>
                  ))}
                </>
              )}
            </select>
          </div>

          {currentDef && previewVariantId && (
            <div className="editor-section">
              <div className="editor-label">{getUiText(lang, "skinLabel")}</div>
              <button
                type="button"
                className="skin-trigger"
                aria-expanded={skinPickerOpen}
                onClick={() => setSkinPickerOpen((open) => !open)}
              >
                <span className="skin-trigger__thumb">
                  <AssetIcon kind="character" id={previewVariantId} alt="" />
                </span>
                <span className="skin-trigger__text">
                  {getUiText(lang, "skinToggle", { n: visibleVariants.length })}
                </span>
                <span className="skin-trigger__chevron" aria-hidden="true">
                  {skinPickerOpen ? "▴" : "▾"}
                </span>
              </button>

              {skinPickerOpen && (
                <div className="skin-tray">
                  <div className="variant-picker">
                    {visibleVariants.map((vId, idx) => {
                      const isActive =
                        vId === currentDef.defaultVariant ? isDefaultSelected : variant === vId;
                      return (
                        <button
                          key={vId}
                          type="button"
                          aria-pressed={isActive}
                          aria-label={
                            vId === currentDef.defaultVariant
                              ? getUiText(lang, "skinDefault")
                              : getUiText(lang, "skinOptionAria", { n: idx + 1 })
                          }
                          className={`variant-chip ${isActive ? "variant-chip--active" : ""}`}
                          onClick={() => {
                            setVariant(vId === currentDef.defaultVariant ? null : vId);
                            setSkinPickerOpen(false);
                          }}
                        >
                          <AssetIcon kind="character" id={vId} alt="" />
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      aria-pressed={isDefaultSelected}
                      className={`ds-btn ds-btn--sm variant-default-btn ${isDefaultSelected ? "ds-btn--teal" : ""}`}
                      onClick={() => {
                        setVariant(null);
                        setSkinPickerOpen(false);
                      }}
                    >
                      {getUiText(lang, "skinDefault")}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="editor-section">
            <div className="editor-label">{getUiText(lang, "insightLabel")}</div>
            <div className="seg-grid seg-grid--4">
              {([0, 1, 2, 3] as const).map((lv) => (
                <button
                  key={lv}
                  type="button"
                  disabled={lv > maxInsight}
                  aria-pressed={insight === lv}
                  aria-label={getUiText(lang, "insightAria", { n: lv })}
                  className={`ds-btn ds-btn--sm insight-btn ${insight === lv ? "ds-btn--teal" : ""}`}
                  onClick={() => handleInsightChange(lv)}
                >
                  {lv === 0 ? getUiText(lang, "insightNone") : <InsightGlyph insight={lv} />}
                </button>
              ))}
            </div>
          </div>

          <div className="editor-section">
            <div className="editor-label">{getUiText(lang, "levelLabel")}</div>
            <div className="level-row">
              <div className="ds-stepper">
                <button
                  type="button"
                  className="ds-btn ds-btn--sm"
                  aria-label={getUiText(lang, "levelDecreaseAria")}
                  disabled={level <= 1}
                  onClick={() => stepLevel(-1)}
                >
                  −
                </button>
                <span className="ds-stepper__value">LV. {level}</span>
                <button
                  type="button"
                  className="ds-btn ds-btn--sm"
                  aria-label={getUiText(lang, "levelIncreaseAria")}
                  disabled={level >= levelCap}
                  onClick={() => stepLevel(1)}
                >
                  +
                </button>
              </div>
              <div className="level-presets">
                {presetLevels.map((lv) => (
                  <button
                    key={lv}
                    type="button"
                    aria-pressed={level === lv}
                    className={`ds-btn ds-btn--sm ${level === lv ? "ds-btn--teal" : ""}`}
                    onClick={() => setLevel(lv)}
                  >
                    {lv}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="editor-section">
            <div className="editor-label">{getUiText(lang, "portrayLabel")}</div>
            <div className="seg-grid seg-grid--6">
              {([0, 1, 2, 3, 4, 5] as const).map((p) => (
                <button
                  key={p}
                  type="button"
                  aria-pressed={portray === p}
                  className={`ds-btn ds-btn--sm ${portray === p ? "ds-btn--teal" : ""}`}
                  onClick={() => setPortray(p)}
                >
                  {p}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="modal-card__footer">
          {item && onDelete ? (
            <button
              type="button"
              className="ds-btn ds-btn--md ds-btn--danger"
              onClick={() => onDelete(item.id)}
            >
              {getUiText(lang, "remove")}
            </button>
          ) : (
            <span />
          )}
          <div className="modal-card__footer-right">
            <button type="button" className="ds-btn ds-btn--md" onClick={onClose}>
              {getUiText(lang, "cancel")}
            </button>
            <button
              type="button"
              className="ds-btn ds-btn--md ds-btn--primary"
              disabled={!currentDef}
              onClick={handleSubmit}
            >
              {getUiText(lang, "done")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
