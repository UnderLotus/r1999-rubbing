import "./styles/tokens.css";
import "./styles/design-system.css";
import "./styles/global.css";
import "./styles/character-card.css";
import "./styles/insight-glyph.css";
import "./styles/lang-switcher.css";
import "./styles/app.css";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { buildExportLinks } from "./codecs/exportLinks";
import { AssetIcon } from "./components/AssetIcon";
import { CharacterCardView } from "./components/CharacterCardView";
import { CharacterEditorModal } from "./components/CharacterEditorModal";
import { LangSwitcher } from "./components/LangSwitcher";
import { PendingReviewPanel } from "./components/PendingReviewPanel";
import { PsychubeEditorModal } from "./components/PsychubeEditorModal";
import { RelatedTools } from "./components/RelatedTools";
import { getUiText, type UiTextKey } from "./i18n/ui";
import type { ConfirmedCharacter, ConfirmedPsychube } from "./recognition/contract";
import {
  detectScreenshotLanguage,
  SCREENSHOT_LANGUAGES,
  type ScreenshotLanguage,
} from "./recognition/languages";
import {
  mergeRecognizedCharacter,
  mergeRecognizedPsychube,
  recognizeScreenshotFiles,
  type BatchRecognitionResult,
  type PendingCharacterCard,
  type PendingPsychubeCard,
  type RecognitionProgress,
  type RecognizedCharacterItem,
  type RecognizedPsychubeItem,
} from "./recognition/recognizeBatch";
import { RecognitionAssetError } from "./recognition/visualPack";
import { assetSrc } from "./utils/assets";
import {
  characterById,
  clampLevelForInsight,
  compareCharactersByFleetOrder,
  comparePsychubesByFleetOrder,
  getCharacterName,
  getPsychubeName,
  isCharacterVisible,
  isPsychubeVisible,
  isVariantVisible,
  resolveVisibleVariant,
} from "./utils/catalogHelpers";
import { SITE_URL } from "./utils/site-links";
import { useModalDialog } from "./utils/useModalDialog";

const KOFI_URL = "https://ko-fi.com/H2Y624M8O8";

const ACCEPTED_IMAGE_TYPES =
  "image/png,image/jpeg,image/webp,image/heic,image/heif,.heic,.heif";

const LANG_STORAGE_KEY = "r1999-box-rubbing:lang";
const FUTURE_STORAGE_KEY = "r1999-box-rubbing:futureSight";
const SUPPORTED_LANGS = new Set<string>(SCREENSHOT_LANGUAGES.map((l) => l.code));

let nextStagedSeq = 0;

function detectInitialLanguage(): ScreenshotLanguage {
  try {
    const saved = typeof localStorage === "undefined" ? null : localStorage.getItem(LANG_STORAGE_KEY);
    if (saved && SUPPORTED_LANGS.has(saved)) return saved as ScreenshotLanguage;
  } catch {
    // Storage unavailable
  }
  return detectScreenshotLanguage(
    typeof navigator === "undefined" ? "" : navigator.language,
  );
}

function readInitialFutureSight(): boolean {
  try {
    return typeof localStorage !== "undefined" && localStorage.getItem(FUTURE_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

interface StagedFile {
  id: string;
  file: File;
  previewUrl: string;
  thumbFailed?: boolean;
}

export default function App(): React.JSX.Element {
  const [lang, setLang] = useState<ScreenshotLanguage>(detectInitialLanguage);
  const [showFutureSight, setShowFutureSight] = useState<boolean>(readInitialFutureSight);
  const [showFutureConfirm, setShowFutureConfirm] = useState(false);
  const [futureNotice, setFutureNotice] = useState(false);
  const t = useCallback(
    (key: UiTextKey, params?: Record<string, string | number>) => getUiText(lang, key, params),
    [lang],
  );
  const [staged, setStaged] = useState<StagedFile[]>([]);
  const [isDragging, setIsDragging] = useState(false);

  const [processing, setProcessing] = useState(false);
  const [progress, setProgress] = useState<RecognitionProgress | null>(null);
  const [fatalError, setFatalError] = useState<string | null>(null);

  const [hasResults, setHasResults] = useState(false);
  const [characters, setCharacters] = useState<RecognizedCharacterItem[]>([]);
  const [pendingChars, setPendingChars] = useState<PendingCharacterCard[]>([]);
  const [psychubes, setPsychubes] = useState<RecognizedPsychubeItem[]>([]);
  const [pendingPsy, setPendingPsy] = useState<PendingPsychubeCard[]>([]);
  const [fileErrors, setFileErrors] = useState<BatchRecognitionResult["errors"]>([]);
  const [copiedTarget, setCopiedTarget] = useState<"roster" | "fleet" | null>(null);

  const [editingChar, setEditingChar] = useState<RecognizedCharacterItem | null | undefined>(
    undefined,
  );
  const [editingPsy, setEditingPsy] = useState<RecognizedPsychubeItem | null | undefined>(
    undefined,
  );

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const futureDialogRef = useRef<HTMLDivElement | null>(null);
  const stagedRef = useRef<StagedFile[]>([]);
  stagedRef.current = staged;
  const copyTimerRef = useRef<number | null>(null);
  const futureNoticeTimerRef = useRef<number | null>(null);

  const closeFutureConfirm = useCallback(() => setShowFutureConfirm(false), []);
  useModalDialog(futureDialogRef, showFutureConfirm, closeFutureConfirm);

  // Keep <html lang>, <title>, and localStorage aligned with selected UI language
  useEffect(() => {
    document.documentElement.lang = lang;
    document.title = getUiText(lang, "appTitle");
    try {
      localStorage.setItem(LANG_STORAGE_KEY, lang);
    } catch {
      // Storage unavailable
    }
  }, [lang]);

  useEffect(() => {
    try {
      localStorage.setItem(FUTURE_STORAGE_KEY, showFutureSight ? "1" : "0");
    } catch {
      // Storage unavailable
    }
  }, [showFutureSight]);

  useEffect(() => {
    return () => {
      for (const s of stagedRef.current) URL.revokeObjectURL(s.previewUrl);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      if (futureNoticeTimerRef.current !== null) window.clearTimeout(futureNoticeTimerRef.current);
    };
  }, []);

  const addFiles = useCallback((fileList: FileList | File[] | null): void => {
    if (!fileList || fileList.length === 0) return;
    const incoming = Array.from(fileList).filter(
      (f) => f.type.startsWith("image/") || /\.(png|jpe?g|webp|heic|heif)$/i.test(f.name),
    );
    if (incoming.length === 0) return;
    const next: StagedFile[] = incoming.map((file) => ({
      id: `staged-${++nextStagedSeq}`,
      file,
      previewUrl: URL.createObjectURL(file),
    }));
    setStaged((prev) => [...prev, ...next]);
    setFatalError(null);
  }, []);

  const blockWindowUpload =
    processing || editingChar !== undefined || editingPsy !== undefined || showFutureConfirm;

  // Keep file drag interception mounted even while uploads are blocked so drops never navigate away
  useEffect(() => {
    if (blockWindowUpload) {
      setIsDragging(false);
    }
    let dragDepth = 0;

    function onPaste(event: ClipboardEvent): void {
      if (blockWindowUpload) return;
      const items = event.clipboardData?.items;
      if (!items) return;
      const files: File[] = [];
      for (const item of items) {
        if (item.kind === "file") {
          const file = item.getAsFile();
          if (
            file &&
            (file.type.startsWith("image/") ||
              /\.(png|jpe?g|webp|heic|heif)$/i.test(file.name))
          ) {
            files.push(file);
          }
        }
      }
      if (files.length > 0) {
        event.preventDefault();
        addFiles(files);
      }
    }

    function hasFiles(event: DragEvent): boolean {
      return Boolean(event.dataTransfer?.types?.includes("Files"));
    }

    function onDragEnter(event: DragEvent): void {
      if (!hasFiles(event)) return;
      event.preventDefault();
      if (blockWindowUpload) return;
      dragDepth += 1;
      setIsDragging(true);
    }

    function onDragOver(event: DragEvent): void {
      if (!hasFiles(event)) return;
      event.preventDefault();
      if (blockWindowUpload && event.dataTransfer) {
        event.dataTransfer.dropEffect = "none";
      }
    }

    function onDragLeave(event: DragEvent): void {
      if (!hasFiles(event)) return;
      if (blockWindowUpload) return;
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) setIsDragging(false);
    }

    function onDrop(event: DragEvent): void {
      if (!hasFiles(event)) return;
      event.preventDefault();
      dragDepth = 0;
      setIsDragging(false);
      if (blockWindowUpload) return;
      if (event.dataTransfer?.files) addFiles(event.dataTransfer.files);
    }

    window.addEventListener("paste", onPaste);
    window.addEventListener("dragenter", onDragEnter);
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("paste", onPaste);
      window.removeEventListener("dragenter", onDragEnter);
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("drop", onDrop);
    };
  }, [addFiles, blockWindowUpload]);

  function removeStaged(id: string): void {
    const target = stagedRef.current.find((s) => s.id === id);
    if (target) URL.revokeObjectURL(target.previewUrl);
    setStaged((prev) => prev.filter((s) => s.id !== id));
  }

  function clearStaged(idsToClear?: ReadonlySet<string>): void {
    const current = stagedRef.current;
    for (const s of current) {
      if (!idsToClear || idsToClear.has(s.id)) {
        URL.revokeObjectURL(s.previewUrl);
      }
    }
    if (idsToClear) {
      setStaged((prev) => prev.filter((s) => !idsToClear.has(s.id)));
    } else {
      setStaged([]);
    }
  }

  async function handleStartRecognition(appendToExisting = false): Promise<void> {
    const batch = stagedRef.current;
    if (batch.length === 0 || processing) return;
    const batchIds = new Set(batch.map((s) => s.id));
    setProcessing(true);
    setFatalError(null);
    setProgress({
      stage: "loading-assets",
      current: 0,
      total: batch.length,
      recognizedCharacters: 0,
      recognizedPsychubes: 0,
    });

    try {
      const files = batch.map((s) => s.file);
      const res = await recognizeScreenshotFiles(files, (p) => setProgress(p));

      if (appendToExisting && hasResults) {
        setCharacters((prev) => {
          const map = new Map(prev.map((c) => [c.id, c]));
          for (const item of res.characters) {
            const existing = map.get(item.id);
            map.set(item.id, existing ? mergeRecognizedCharacter(existing, item) : item);
          }
          return [...map.values()];
        });
        setPendingChars((prev) => [...prev, ...res.pendingCharacters]);
        setPsychubes((prev) => {
          const map = new Map(prev.map((p) => [p.psychubeId, p]));
          for (const item of res.psychubes) {
            const existing = map.get(item.psychubeId);
            map.set(item.psychubeId, existing ? mergeRecognizedPsychube(existing, item) : item);
          }
          return [...map.values()];
        });
        setPendingPsy((prev) => [...prev, ...res.pendingPsychubes]);
        setFileErrors((prev) => [...prev, ...res.errors]);
      } else {
        setCharacters(res.characters);
        setPendingChars(res.pendingCharacters);
        setPsychubes(res.psychubes);
        setPendingPsy(res.pendingPsychubes);
        setFileErrors(res.errors);
      }

      setHasResults(true);
      clearStaged(batchIds);
    } catch (err) {
      setFatalError(
        err instanceof RecognitionAssetError
          ? t("loadAssetsFailed")
          : t("recognitionFailed"),
      );
    } finally {
      setProcessing(false);
      setProgress(null);
    }
  }

  function handleResetAll(): void {
    clearStaged();
    setHasResults(false);
    setCharacters([]);
    setPendingChars([]);
    setPsychubes([]);
    setPendingPsy([]);
    setFileErrors([]);
    setFatalError(null);
  }

  async function handleCopyLink(url: string, target: "roster" | "fleet"): Promise<void> {
    let ok = false;
    try {
      await navigator.clipboard.writeText(url);
      ok = true;
    } catch {
      try {
        const ta = document.createElement("textarea");
        ta.value = url;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        ok = document.execCommand("copy");
        document.body.removeChild(ta);
      } catch {
        ok = false;
      }
    }
    if (ok) {
      setCopiedTarget(target);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedTarget((prev) => (prev === target ? null : prev));
        copyTimerRef.current = null;
      }, 1600);
    } else {
      window.prompt(t("copyFailed"), url);
    }
  }

  function handleResolvePendingChar(tempId: string, charId: string, variantId: string): void {
    const card = pendingChars.find((c) => c.tempId === tempId);
    if (!card) return;
    const def = characterById.get(charId);
    const maxInsight = def?.maxInsight ?? 3;
    const cleanInsight = Math.min(maxInsight, card.insight) as 0 | 1 | 2 | 3;
    const cleanLevel = clampLevelForInsight(card.level, cleanInsight);
    const resolvedVariant = def && variantId === def.defaultVariant ? null : variantId;

    setCharacters((prev) => {
      const idx = prev.findIndex((c) => c.id === charId);
      const nextItem: RecognizedCharacterItem = {
        id: charId,
        insight: cleanInsight,
        level: cleanLevel,
        portray: card.portray,
        variant: resolvedVariant,
        needsReview: false,
        reviewReasons: [],
        confidence: { character: 1, variant: 1, insight: 0.8, level: 0.8, portray: 0.8 },
        portraitCandidates: card.candidates,
        evidenceCropUrl: card.evidenceCropUrl,
        sourceFiles: [card.sourceFile],
      };
      if (idx === -1) return [nextItem, ...prev];
      const copy = [...prev];
      const merged = mergeRecognizedCharacter(copy[idx]!, nextItem);
      const reviewReasons = merged.reviewReasons.filter((r) => r !== "variant");
      copy[idx] = {
        ...merged,
        variant: resolvedVariant,
        confidence: { ...merged.confidence, variant: 1 },
        reviewReasons,
        needsReview: reviewReasons.length > 0,
      };
      return copy;
    });
    setPendingChars((prev) => prev.filter((c) => c.tempId !== tempId));
  }

  function handleResolvePendingPsy(tempId: string, psychubeId: string): void {
    const card = pendingPsy.find((p) => p.tempId === tempId);
    if (!card) return;
    setPsychubes((prev) => {
      const idx = prev.findIndex((p) => p.psychubeId === psychubeId);
      const nextItem: RecognizedPsychubeItem = {
        psychubeId,
        amplification: card.amplification,
        needsReview: false,
        reviewReasons: [],
        confidence: { psychube: 1, amplification: 0.8 },
        candidates: card.candidates,
        evidenceCropUrl: card.evidenceCropUrl,
        sourceFiles: [card.sourceFile],
      };
      if (idx === -1) return [nextItem, ...prev];
      const copy = [...prev];
      copy[idx] = mergeRecognizedPsychube(copy[idx]!, nextItem);
      return copy;
    });
    setPendingPsy((prev) => prev.filter((p) => p.tempId !== tempId));
  }

  function handleSaveCharacter(updated: RecognizedCharacterItem, previousId: string | null): void {
    setCharacters((prev) => {
      if (previousId !== null && previousId === updated.id) {
        return prev.map((c) => (c.id === updated.id ? updated : c));
      }
      const existingIdx = prev.findIndex((c) => c.id === updated.id);
      const withoutPrev = prev.filter((c) => c.id !== previousId);
      if (existingIdx !== -1) {
        return withoutPrev.map((c) => (c.id === updated.id ? updated : c));
      }
      return [updated, ...withoutPrev];
    });
    setEditingChar(undefined);
  }

  function handleDeleteCharacter(id: string): void {
    setCharacters((prev) => prev.filter((c) => c.id !== id));
    setEditingChar(undefined);
  }

  function handleSavePsychube(updated: RecognizedPsychubeItem, previousId: string | null): void {
    setPsychubes((prev) => {
      if (previousId !== null && previousId === updated.psychubeId) {
        return prev.map((p) => (p.psychubeId === updated.psychubeId ? updated : p));
      }
      const existingIdx = prev.findIndex((p) => p.psychubeId === updated.psychubeId);
      const withoutPrev = prev.filter((p) => p.psychubeId !== previousId);
      if (existingIdx !== -1) {
        return withoutPrev.map((p) => (p.psychubeId === updated.psychubeId ? updated : p));
      }
      return [updated, ...withoutPrev];
    });
    setEditingPsy(undefined);
  }

  function handleDeletePsychube(id: string): void {
    setPsychubes((prev) => prev.filter((p) => p.psychubeId !== id));
    setEditingPsy(undefined);
  }

  const hasFutureContent = useMemo(
    () =>
      characters.some(
        (c) =>
          !isCharacterVisible(c.id, false) ||
          (c.variant !== null && !isVariantVisible(c.id, c.variant, false)),
      ) || psychubes.some((p) => !isPsychubeVisible(p.psychubeId, false)),
    [characters, psychubes],
  );

  function handleToggleFutureSight(): void {
    if (showFutureSight) {
      setShowFutureSight(false);
      if (hasFutureContent) {
        setFutureNotice(true);
        if (futureNoticeTimerRef.current !== null) {
          window.clearTimeout(futureNoticeTimerRef.current);
        }
        futureNoticeTimerRef.current = window.setTimeout(() => {
          setFutureNotice(false);
          futureNoticeTimerRef.current = null;
        }, 3000);
      }
    } else {
      setShowFutureConfirm(true);
    }
  }

  const visibleCharacters = useMemo(
    () =>
      characters
        .filter((c) => isCharacterVisible(c.id, showFutureSight))
        .sort((a, b) => compareCharactersByFleetOrder(a.id, b.id)),
    [characters, showFutureSight],
  );

  const visiblePsychubes = useMemo(
    () =>
      psychubes
        .filter((p) => isPsychubeVisible(p.psychubeId, showFutureSight))
        .sort((a, b) => comparePsychubesByFleetOrder(a.psychubeId, b.psychubeId)),
    [psychubes, showFutureSight],
  );

  const confirmedCharacters: ConfirmedCharacter[] = useMemo(
    () =>
      visibleCharacters.map((c) => ({
        id: c.id,
        insight: c.insight,
        level: c.level,
        portray: c.portray,
        variant:
          c.variant && isVariantVisible(c.id, c.variant, showFutureSight)
            ? c.variant
            : null,
      })),
    [visibleCharacters, showFutureSight],
  );

  const confirmedPsychubes: ConfirmedPsychube[] = useMemo(
    () =>
      visiblePsychubes.map((p) => ({
        psychubeId: p.psychubeId,
        amplification: p.amplification,
      })),
    [visiblePsychubes],
  );

  const exportLinks = useMemo(
    () => buildExportLinks(confirmedCharacters, confirmedPsychubes, { showFutureSight }),
    [confirmedCharacters, confirmedPsychubes, showFutureSight],
  );

  const pendingTotal = useMemo(() => {
    const visibleCharPending = pendingChars.filter((card) =>
      card.candidates.some(
        (cand) =>
          isCharacterVisible(cand.charId, showFutureSight) &&
          isVariantVisible(cand.charId, cand.variantId, showFutureSight),
      ),
    ).length;
    const visiblePsyPending = pendingPsy.filter((card) =>
      card.candidates.some((cand) => isPsychubeVisible(cand.value, showFutureSight)),
    ).length;
    return visibleCharPending + visiblePsyPending;
  }, [pendingChars, pendingPsy, showFutureSight]);

  return (
    <div className="app-shell">
      {/* Bar 1: Compact Fleet-style Header */}
      <header className="paper app-header">
        <h1 className="app-header__title">{t("appTitle")}</h1>
        <div className="app-header__controls">
          <button
            type="button"
            className={`ds-btn ds-btn--sm ds-btn--ghost future-toggle ${
              showFutureSight ? "future-toggle--on" : ""
            }`}
            aria-label={t("futureSight")}
            title={showFutureSight ? t("futureOn") : t("futureOff")}
            aria-pressed={showFutureSight}
            onClick={handleToggleFutureSight}
          >
            {showFutureSight ? (
              <svg
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0" />
                <circle cx="12" cy="12" r="3" />
              </svg>
            ) : (
              <svg
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49" />
                <path d="M14.084 14.158a3 3 0 0 1-4.242-4.242" />
                <path d="M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143" />
                <path d="m2 2 20 20" />
              </svg>
            )}
            <span>{t("futureSight")}</span>
          </button>
          <LangSwitcher value={lang} onChange={setLang} />
        </div>
      </header>

      {futureNotice && (
        <div className="future-notice" role="status">
          {t("futureHiddenNotice")}
        </div>
      )}

      <main className="app-main">
        {/* Bar 2: Unified Action Bar (Upload + Paste/Drop + Export Links) */}
        <section className={`paper action-bar ${isDragging ? "action-bar--dragging" : ""}`}>
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept={ACCEPTED_IMAGE_TYPES}
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            onChange={(e) => {
              addFiles(e.target.files);
              e.target.value = "";
            }}
          />

          {!hasResults ? (
            <div className="action-bar__upload-row">
              <button
                type="button"
                className="ds-btn ds-btn--md"
                disabled={processing}
                onClick={() => fileInputRef.current?.click()}
              >
                {t("selectScreenshots")}
              </button>
              {staged.length > 0 ? (
                <>
                  <button
                    type="button"
                    className="ds-btn ds-btn--md ds-btn--primary"
                    disabled={processing}
                    onClick={() => void handleStartRecognition(false)}
                  >
                    {processing
                      ? t("recognizing")
                      : t("startRecognition", { n: staged.length })}
                  </button>
                  <button
                    type="button"
                    className="ds-btn ds-btn--sm ds-btn--ghost"
                    disabled={processing}
                    onClick={() => clearStaged()}
                  >
                    {t("clear")}
                  </button>
                </>
              ) : (
                <span className="action-bar__hint">{t("uploadHint")}</span>
              )}
            </div>
          ) : (
            <div className="action-bar__toolbar">
              <div className="action-bar__left">
                <div className="action-bar__summary">
                  {t("summaryChars", { n: exportLinks.characterCount })} ·{" "}
                  {t("summaryPsys", { n: exportLinks.psychubeCount })}
                  {pendingTotal > 0 && (
                    <span className="action-bar__pending">
                      {t("summaryPending", { n: pendingTotal })}
                    </span>
                  )}
                </div>
                <div className="action-bar__tools">
                  <button
                    type="button"
                    className="ds-btn ds-btn--sm"
                    disabled={processing}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    {t("addScreenshots")}
                  </button>
                  <button
                    type="button"
                    className="ds-btn ds-btn--sm ds-btn--ghost"
                    disabled={processing}
                    onClick={handleResetAll}
                  >
                    {t("clear")}
                  </button>
                </div>
              </div>

              <div className="action-bar__exports">
                <span className="sr-only" role="status" aria-live="polite">
                  {copiedTarget ? t("copied") : ""}
                </span>
                {exportLinks.rosterUrl && (
                  <div className="export-group">
                    <a
                      className="ds-btn ds-btn--md ds-btn--teal export-group__link"
                      href={exportLinks.rosterUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={t("importRosterTitle")}
                    >
                      {t("importRoster")}
                    </a>
                    <button
                      type="button"
                      className="ds-btn ds-btn--md ds-btn--teal-soft export-group__copy"
                      aria-label={t("copyRosterAria")}
                      onClick={() => void handleCopyLink(exportLinks.rosterUrl!, "roster")}
                    >
                      {copiedTarget === "roster" ? t("copied") : t("copy")}
                    </button>
                  </div>
                )}

                {exportLinks.fleetUrl && (
                  <div className="export-group">
                    <a
                      className="ds-btn ds-btn--md ds-btn--primary export-group__link"
                      href={exportLinks.fleetUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={t("importFleetTitle")}
                    >
                      {t("importFleet")}
                    </a>
                    <button
                      type="button"
                      className="ds-btn ds-btn--md ds-btn--primary-soft export-group__copy"
                      aria-label={t("copyFleetAria")}
                      onClick={() => void handleCopyLink(exportLinks.fleetUrl!, "fleet")}
                    >
                      {copiedTarget === "fleet" ? t("copied") : t("copy")}
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {staged.length > 0 && (
            <div className="staged-strip">
              <ul className="staged-grid">
                {staged.map((item, idx) => (
                  <li key={item.id} className="staged-card">
                    {item.thumbFailed ? (
                      <span className="staged-card__thumb staged-card__thumb--badge" aria-hidden="true">
                        #{idx + 1}
                      </span>
                    ) : (
                      <img
                        src={item.previewUrl}
                        alt={t("stagedImageAlt", { n: idx + 1 })}
                        className="staged-card__thumb"
                        onError={() =>
                          setStaged((prev) =>
                            prev.map((s) => (s.id === item.id ? { ...s, thumbFailed: true } : s)),
                          )
                        }
                      />
                    )}
                    <button
                      type="button"
                      className="ds-btn ds-btn--sm ds-btn--ghost staged-card__remove"
                      aria-label={t("removeFileAria", { n: idx + 1 })}
                      disabled={processing}
                      onClick={() => removeStaged(item.id)}
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ul>
              {hasResults && (
                <div className="staged-strip__actions">
                  <button
                    type="button"
                    className="ds-btn ds-btn--sm ds-btn--teal"
                    disabled={processing}
                    onClick={() => void handleStartRecognition(true)}
                  >
                    {processing
                      ? t("recognizing")
                      : t("recognizeAdded", { n: staged.length })}
                  </button>
                  <button
                    type="button"
                    className="ds-btn ds-btn--sm ds-btn--ghost"
                    disabled={processing}
                    onClick={() => clearStaged()}
                  >
                    {t("cancel")}
                  </button>
                </div>
              )}
            </div>
          )}

          {processing && progress && (
            <div className="progress-banner" role="status" aria-live="polite">
              {progress.stage === "loading-assets"
                ? t("loadingAssets")
                : t("recognizingProgress", {
                    current: progress.current,
                    total: progress.total,
                  })}
            </div>
          )}

          {fatalError && (
            <div className="error-banner" role="alert">
              {fatalError}
            </div>
          )}
        </section>

        {fileErrors.length > 0 && (
          <section className="paper notice-panel" role="alert">
            {t("unreadableImages", { n: fileErrors.length })}
          </section>
        )}

        <PendingReviewPanel
          pendingCharacters={pendingChars}
          pendingPsychubes={pendingPsy}
          lang={lang}
          showFutureSight={showFutureSight}
          onResolveCharacter={handleResolvePendingChar}
          onDismissCharacter={(id) =>
            setPendingChars((prev) => prev.filter((c) => c.tempId !== id))
          }
          onResolvePsychube={handleResolvePendingPsy}
          onDismissPsychube={(id) =>
            setPendingPsy((prev) => prev.filter((p) => p.tempId !== id))
          }
        />

        {hasResults && (
          <section className="paper results-section">
            <div className="section-header">
              <h2 className="section-title">
                {t("charactersSection", { n: visibleCharacters.length })}
              </h2>
              <button
                type="button"
                className="ds-btn ds-btn--sm"
                onClick={() => setEditingChar(null)}
              >
                {t("addItem")}
              </button>
            </div>

            {visibleCharacters.length === 0 ? (
              <div className="empty-hint">{t("noCharactersFound")}</div>
            ) : (
              <div className="char-grid">
                {visibleCharacters.map((item) => {
                  const displayVariant = resolveVisibleVariant(
                    item.id,
                    item.variant,
                    showFutureSight,
                  );
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className="char-tile"
                      onClick={() => setEditingChar(item)}
                      title={t("editTooltip")}
                    >
                      <CharacterCardView
                        name={getCharacterName(item.id, lang)}
                        variantId={displayVariant}
                        level={item.level}
                        insight={item.insight}
                        portray={item.portray}
                      />
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        )}

        {hasResults && (
          <section className="paper results-section">
            <div className="section-header">
              <h2 className="section-title">
                {t("psychubesSection", { n: visiblePsychubes.length })}
              </h2>
              <button
                type="button"
                className="ds-btn ds-btn--sm"
                onClick={() => setEditingPsy(null)}
              >
                {t("addItem")}
              </button>
            </div>

            {visiblePsychubes.length === 0 ? (
              <div className="empty-hint">{t("noPsychubesFound")}</div>
            ) : (
              <div className="psy-grid">
                {visiblePsychubes.map((item) => (
                  <button
                    key={item.psychubeId}
                    type="button"
                    className="psy-card"
                    onClick={() => setEditingPsy(item)}
                    title={t("editTooltip")}
                  >
                    <div className="psy-card__icon-wrap">
                      <AssetIcon
                        kind="psychube"
                        id={item.psychubeId}
                        alt=""
                        className="psy-card__icon"
                      />
                      {item.amplification > 1 && (
                        <span
                          className="psy-card__amp"
                          aria-label={t("ampAria", { n: item.amplification })}
                        >
                          {item.amplification}
                        </span>
                      )}
                    </div>
                    <div className="psy-card__name" title={getPsychubeName(item.psychubeId, lang)}>
                      {getPsychubeName(item.psychubeId, lang)}
                    </div>
                  </button>
                ))}
              </div>
            )}
          </section>
        )}
      </main>

      <footer className="page-footer">
        <RelatedTools lang={lang} current="rubbing" />
        <a
          className="repo-banner"
          href={SITE_URL}
          target="_blank"
          rel="noopener noreferrer"
          title={t("underLotusHome")}
        >
          <svg
            width="22"
            height="22"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.403 5.403 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4" />
            <path d="M9 18c-4.51 2-5-2-7-2" />
          </svg>
          <span className="repo-banner__text">
            <span className="repo-banner__name">underlotus</span>
            <span className="repo-banner__url">{SITE_URL.replace("https://", "")}</span>
          </span>
        </a>
        <a
          className="support-banner"
          href={KOFI_URL}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={t("supportKoFi")}
        >
          <img src={assetSrc("/assets/ui/kofi.png")} alt={t("supportKoFi")} />
        </a>
      </footer>

      {editingChar !== undefined && (
        <CharacterEditorModal
          item={editingChar}
          lang={lang}
          showFutureSight={showFutureSight}
          onSave={handleSaveCharacter}
          onDelete={editingChar ? handleDeleteCharacter : undefined}
          onClose={() => setEditingChar(undefined)}
        />
      )}

      {editingPsy !== undefined && (
        <PsychubeEditorModal
          item={editingPsy}
          lang={lang}
          showFutureSight={showFutureSight}
          onSave={handleSavePsychube}
          onDelete={editingPsy ? handleDeletePsychube : undefined}
          onClose={() => setEditingPsy(undefined)}
        />
      )}

      {showFutureConfirm && (
        <div
          className="modal-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowFutureConfirm(false);
          }}
        >
          <div
            ref={futureDialogRef}
            className="paper modal-card modal-card--confirm"
            role="dialog"
            aria-modal="true"
            aria-label={t("futureWarningTitle")}
            tabIndex={-1}
          >
            <div className="modal-card__header">
              <h2 className="modal-card__title">{t("futureWarningTitle")}</h2>
              <button
                type="button"
                className="ds-btn ds-btn--sm ds-btn--ghost"
                aria-label={t("close")}
                onClick={() => setShowFutureConfirm(false)}
              >
                ×
              </button>
            </div>
            <div className="modal-card__body">
              <p className="confirm-body">{t("futureWarningBody")}</p>
            </div>
            <div className="modal-card__footer">
              <span />
              <div className="modal-card__footer-right">
                <button
                  type="button"
                  className="ds-btn ds-btn--md"
                  onClick={() => setShowFutureConfirm(false)}
                >
                  {t("cancel")}
                </button>
                <button
                  type="button"
                  className="ds-btn ds-btn--md ds-btn--primary"
                  onClick={() => {
                    setShowFutureSight(true);
                    setShowFutureConfirm(false);
                  }}
                >
                  {t("confirm")}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
