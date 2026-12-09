/**
 * 共同資料契約（spec §5.1 三層模型、附錄 A1 幾何型別、附錄 A2 校準表型別鏡射）。
 *
 * 三層資料流：
 * 1. 辨識觀測（單一來源）：CharacterObservation / PsychubeObservation
 * 2. 合併後待確認項：MergedCharacter
 * 3. 人工確認後最終輸出：ConfirmedCharacter / ConfirmedPsychube（匯入 payload 的唯一來源）
 *
 * 逐欄位結果只有「有值」或「未定案」兩種狀態，禁止用預設值填未辨識欄位。
 */

// ── §5.1 逐欄位結果 ────────────────────────────────────────────────

/** 有值的逐欄位結果。 */
export interface ResolvedField<T> {
  value: T;
  confidence: number;
}

/** 未定案原因。 */
export type UnresolvedReason =
  | 'low-confidence' // 信心度低於門檻
  | 'ambiguous-candidates' // 前兩名候選差距過小
  | 'merge-conflict' // 來源同欄衝突且信心度相近
  | 'legality-conflict'; // 合併後違反 LEVEL_CAPS 或 legalInsights()

/** 未定案的逐欄位結果：保留候選與各來源原值，交由人工確認。 */
export interface UnresolvedField<T> {
  unresolved: true;
  reason: UnresolvedReason;
  candidates: Array<{ value: T; confidence: number }>;
  sources: Array<ResolvedField<T> & { sourceIndex: number }>;
}

export type Field<T> = ResolvedField<T> | UnresolvedField<T>;

// ── 辨識觀測（單一來源） ──────────────────────────────────────────

/** 單一來源（一張截圖的一張卡）的角色觀測。crop 為該卡裁切，供人工確認與衝突回溯。 */
export interface CharacterObservation {
  sourceIndex: number;
  /** 身分定案後才進入合併；unresolved 時整卡走人工確認旁路，不以猜測 ID 參與去重。 */
  character: Field<{ id: string; name: string }>;
  insight: Field<0 | 1 | 2 | 3>;
  level: Field<number>;
  portray: Field<0 | 1 | 2 | 3 | 4 | 5>;
  /** 皮膚（6 位 variant ID）。無有效觀測時為 unresolved；未定案可匯出。 */
  variant: Field<string>;
  crop: ImageBitmap;
}

/** 單一來源的心相觀測。 */
export interface PsychubeObservation {
  sourceIndex: number;
  psychubeId: Field<string>;
  amplification: Field<1 | 2 | 3 | 4 | 5>;
  crop: ImageBitmap;
}

// ── 合併後待確認項 ────────────────────────────────────────────────

/** 跨來源合併後的角色待確認項。id 為官方 Base ID，存在即代表身分已定案。 */
export interface MergedCharacter {
  id: string;
  insight: Field<0 | 1 | 2 | 3>;
  level: Field<number>;
  portray: Field<0 | 1 | 2 | 3 | 4 | 5>;
  variant: Field<string>;
  sources: Array<{ sourceIndex: number; observation: CharacterObservation }>;
}

// ── 人工確認後的最終輸出（匯入 payload 的唯一來源） ──────────────

export interface ConfirmedCharacter {
  id: string;
  insight: 0 | 1 | 2 | 3;
  level: number;
  portray: 0 | 1 | 2 | 3 | 4 | 5;
  /** 使用者可顯式保留未知（目標站顯示預設皮膚）。 */
  variant: string | null;
}

export interface ConfirmedPsychube {
  psychubeId: string;
  amplification: 1 | 2 | 3 | 4 | 5;
}

// ── 附錄 A1 幾何型別與座標系 ──────────────────────────────────────

/** normalized image coordinates; a candidate frame may exceed 0..1 before viewport cropping. */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface TextBox {
  text: string;
  box: Rect;
  confidence: number;
}

/**
 * DOM-independent raster shared by character and psychube locators.
 * `data` is interleaved grayscale, RGB, or RGBA samples.
 */
export interface RecognitionRaster {
  width: number;
  height: number;
  data: ArrayLike<number>;
  channels?: 1 | 3 | 4;
}

/**
 * Candidate geometry only. It is an inferred full-card frame and may exceed the image
 * bounds; consumers intersect it with the runtime viewport before cropping.
 * Completeness and ROI visibility belong to ticket 21, not this seam.
 */
export interface CardFrame {
  sourceIndex: number;
  frame: Rect;
}

// ── 附錄 A2 校準表（geometry.json）型別鏡射 ───────────────────────

/** 判定門檻；唯一權威是校準表（見 confidence.ts）。 */
export interface Thresholds {
  reliable: number;
  margin: number;
}

/**
 * 卡寬單位（WU）矩形：x／w 為卡寬比例，yFromBottom 為距卡框底緣的卡寬倍數。
 * ROI 一律以此表達——以卡框比例表達的 ROI 無法跨版型通用（見 geometry.json unitDoc）。
 */
export interface CardWidthRect {
  x: number;
  w: number;
  yFromBottom: number;
  h: number;
}

/** 同 WU 語意，但自卡框頂緣起算（心相 ampRoi 用）。 */
export interface CardWidthRectFromTop {
  x: number;
  w: number;
  yFromTop: number;
  h: number;
}

/** Historical Lv-text calibration retained for diagnostics; production ticket09 does not consume OCR anchors. */
export interface AnchorCalibration {
  /** 錨點文字帶中心相對卡框左緣的卡寬比例。 */
  xCenterRatio: number;
  /** 容許偏差（卡寬比例）。 */
  xTolerance: number;
  /** 文字帶寬度（卡寬比例）。 */
  widthRatio: number;
  /** 文字帶底緣距卡框底緣的卡寬倍數。 */
  yBotWU: number;
  /** 文字帶高度（卡寬倍數）。 */
  heightWU: number;
}

/** 四個核心 ROI；characterArea 是可選人物/skin ROI。票 21 使用它們判定可見性，候選框不攜帶該結果。 */
export interface CharacterRoi {
  insight: CardWidthRect;
  level: CardWidthRect;
  name: CardWidthRect;
  portray: CardWidthRect;
  /** 角色頭臉核心區（skin matching 比對範圍，票 14 共用）。 */
  characterArea: CardWidthRect;
}

/**
 * 校準表 geometry.json 的型別鏡射（見 spec 附錄 A2 與票 08 報告 §6）。
 *
 * 只鏡射程式消費的結構欄位；散文說明欄位（unitDoc／anchorDoc／roiDoc／measuredFrom／notes／
 * ampTemplates 等）不鏡射——數值與欄位的唯一權威一律是 geometry.json 本身。
 */
export interface GeometryCalibration {
  version: number;
  frozen: boolean;
  character: {
    /** Historical anchor calibration; not consumed by the production structure grid. */
    anchorClusterToleranceCardWidth: number;
    /** Historical anchor calibration; not consumed by the production structure grid. */
    anchorClusterToleranceYCardWidth: number;
    anchor: AnchorCalibration;
    grid: {
      columns: number;
      /** 卡寬 / 欄距。 */
      cardWidthPitchRatio: number;
      /** 卡高 / 列距（無版型卡高表：卡高一律 per-image 推導）。 */
      cardHeightRowPitchRatio: number;
      rowGapCardHeightRatio: number;
    };
    /** Production raster structure-grid thresholds and search ratios. */
    locator: {
      backgroundQuantile: number;
      foregroundQuantile: number;
      columnProfileSmoothImageRatio: number;
      columnMinCardWidthImageRatio: number;
      columnMaxCardWidthImageRatio: number;
      columnMaxCardWidthCountRatio: number;
      columnSearchStepImageRatio: number;
      /** Per-image raster search range around the calibrated card/pitch ratio. */
      columnPitchRatioSearchRange: number;
      /** Dimensionless step for the per-image card/pitch ratio refinement. */
      columnPitchRatioSearchStep: number;
      columnMinVisibleCardCount: number;
      /** Minimum per-column source-raster visibility fraction for the six-column fit. */
      columnMinVisibleCardRatio: number;
      columnMinContrast: number;
      columnEdgeGradientWeight: number;
      rowProfileSmoothCardWidthRatio: number;
      /** Central card span used by the cross-column drawn-bottom edge profile. */
      bottomEdgeSampleInsetCardWidthRatio: number;
      /** Fraction of the strongest drop below which a sharp edge uses background crossing. */
      bottomEdgeSharpTransitionRatio: number;
      rowBoundaryRefineRadiusCardWidthRatio: number;
      rowMinLengthCardWidthRatio: number;
      rowMergeGapCardWidthRatio: number;
      rowThresholdFractions: number[];
      rowGapMinCardWidthRatio: number;
      rowGapHeightMinLongestRatio: number;
      rowGapHeightMaxLongestRatio: number;
      rowTrustedBottomVisibleRatio: number;
      rowAlignmentToleranceCardHeightRatio: number;
      /** Minimum card-width-unit correction before repeated-row phase overrides a broad edge. */
      rowPhaseCorrectionMinCardWidthRatio: number;
      /** Maximum card-width-unit correction when repeated-row phase contradicts a broad bottom edge. */
      rowPhaseCorrectionMaxCardWidthRatio: number;
      /** Maximum trailing/strongest-drop ratio eligible for the repeated-row phase blend. */
      rowPhaseMaxTrailingDropRatio: number;
      /** Blend weight for phase bottom versus the raster's strongest rising edge. */
      rowPhaseRiseBlend: number;
      rowScoreLongestRatio: number;
      rowScoreMaxLongest: number;
      rowScoreExtraRowPenalty: number;
    };
    roi: CharacterRoi;
  };
  psychube: {
    grid: {
      columns: number;
      cardWidthPitchRatio: number;
      cardHeightRowPitchRatio: number;
      cardAspectWidthHeight: number;
      /** 首欄左緣的圖寬比例（originY 隨捲動變動，無常數）。 */
      originX: number;
    };
    /** 心相卡定位器判定門檻；唯一權威為 geometry.json。 */
    locator: {
      columnProfileTopImageRatio: number;
      backgroundQuantile: number;
      foregroundQuantile: number;
      columnThresholdFraction: number;
      columnRunMaxGapImageRatio: number;
      columnRunMinLengthImageRatio: number;
      fullRunMinWidthRatio: number;
      pitchMinCardWidthRatio: number;
      pitchMaxCardWidthRatio: number;
      minPitchSamples: number;
      maxPitchSpreadCardWidthRatio: number;
      supportRunMinWidthRatio: number;
      supportAlignmentCardWidthRatio: number;
      columnEdgeGradientQuantile: number;
      columnEdgeGradientFraction: number;
      columnPhaseSearchCardWidthRatio: number;
      boundaryInsetLeftCardWidthRatio: number;
      boundaryInsetRightCardWidthRatio: number;
      topGradientMin: number;
      topGradientQuantile: number;
      topGradientFraction: number;
      topRefineMin: number;
      topRefinePeakFraction: number;
      topLookAheadCardHeightRatio: number;
      topLuminanceDeltaMin: number;
      boundaryDedupeCardWidthRatio: number;
      rowPitchToleranceRatio: number;
      rowPitchMinToleranceCardHeightRatio: number;
      bottomSearchStartCardHeightRatio: number;
      bottomSearchEndCardHeightRatio: number;
      bottomGradientMin: number;
      bottomGradientQuantile: number;
      bottomGradientFraction: number;
      frameEdgeInsetImageRatio: number;
    };
    /** 增幅數字 ROI：相對心相卡框左上角、卡寬單位。 */
    ampRoi: CardWidthRectFromTop;
  };
  portrayLuminanceThreshold: number;
  thresholds: Thresholds;
}
