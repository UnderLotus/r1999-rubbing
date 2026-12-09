import { useEffect, useMemo, useState } from "react";
import { recognitionPsychubes } from "../data/recognition-psychube-details";
import { getUiText } from "../i18n/ui";
import type { ScreenshotLanguage } from "../recognition/languages";
import type { RecognizedPsychubeItem } from "../recognition/recognizeBatch";
import { getPsychubeName } from "../utils/catalogHelpers";
import { AssetIcon } from "./AssetIcon";

export interface PsychubeEditorModalProps {
  item: RecognizedPsychubeItem | null;
  lang: ScreenshotLanguage;
  showFutureSight: boolean;
  onSave: (updated: RecognizedPsychubeItem, previousId: string | null) => void;
  onDelete?: (id: string) => void;
  onClose: () => void;
}

export function PsychubeEditorModal({
  item,
  lang,
  showFutureSight,
  onSave,
  onDelete,
  onClose,
}: PsychubeEditorModalProps): React.JSX.Element {
  const [psychubeId, setPsychubeId] = useState<string>(item?.psychubeId ?? "");
  const [amplification, setAmplification] = useState<1 | 2 | 3 | 4 | 5>(
    item?.amplification ?? 1,
  );
  const [search, setSearch] = useState<string>("");

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const availablePsychubes = useMemo(
    () =>
      recognitionPsychubes.filter(
        (p) => showFutureSight || p.released !== false || p.id === item?.psychubeId,
      ),
    [showFutureSight, item?.psychubeId],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return availablePsychubes;
    return availablePsychubes.filter((p) =>
      Object.values(p.names).some((n) => typeof n === "string" && n.toLowerCase().includes(q)),
    );
  }, [availablePsychubes, search]);

  function handleSave(): void {
    if (!psychubeId) return;
    onSave(
      {
        psychubeId,
        amplification,
        needsReview: false,
        reviewReasons: [],
        confidence: item?.confidence ?? { psychube: 1, amplification: 1 },
        candidates: item?.candidates ?? [],
        evidenceCropUrl: item?.evidenceCropUrl ?? null,
        sourceFiles: item?.sourceFiles ?? [],
      },
      item?.psychubeId ?? null,
    );
  }

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={item ? getUiText(lang, "psyModalAria") : getUiText(lang, "addPsychube")}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="paper modal-card">
        <div className="modal-card__header">
          <h2 className="modal-card__title">
            {psychubeId ? getPsychubeName(psychubeId, lang) : getUiText(lang, "addPsychube")}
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
            {psychubeId ? (
              <div className="editor-preview-box editor-preview-box--psychube">
                <AssetIcon
                  kind="psychube"
                  id={psychubeId}
                  alt={getPsychubeName(psychubeId, lang)}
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
            <label className="editor-label" htmlFor="psy-search-input">
              {getUiText(lang, "psychubeLabel")}
            </label>
            <input
              id="psy-search-input"
              type="text"
              className="editor-input"
              placeholder={getUiText(lang, "searchPsychube")}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <select
              className="editor-select"
              value={filtered.some((p) => p.id === psychubeId) ? psychubeId : ""}
              onChange={(e) => {
                if (e.target.value) setPsychubeId(e.target.value);
              }}
            >
              {filtered.length === 0 ? (
                <option value="" disabled>
                  {getUiText(lang, "noMatchPsychube")}
                </option>
              ) : (
                <>
                  {!psychubeId && (
                    <option value="" disabled>
                      {getUiText(lang, "selectPsychubePlaceholder")}
                    </option>
                  )}
                  {filtered.map((p) => (
                    <option key={p.id} value={p.id}>
                      {getPsychubeName(p.id, lang)}
                    </option>
                  ))}
                </>
              )}
            </select>
          </div>

          <div className="editor-section">
            <div className="editor-label">{getUiText(lang, "amplificationLabel")}</div>
            <div className="seg-grid seg-grid--5">
              {([1, 2, 3, 4, 5] as const).map((amp) => (
                <button
                  key={amp}
                  type="button"
                  aria-pressed={amplification === amp}
                  className={`ds-btn ds-btn--sm ${amplification === amp ? "ds-btn--teal" : ""}`}
                  onClick={() => setAmplification(amp)}
                >
                  {amp}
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
              onClick={() => onDelete(item.psychubeId)}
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
              disabled={!psychubeId}
              onClick={handleSave}
            >
              {getUiText(lang, "done")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
