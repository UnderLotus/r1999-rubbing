/**
 * 辨識管線與匯出共用資料契約（欄位結果、確認輸出與 geometry.json 校準型別）。
 */

export interface ResolvedField<T> {
  value: T;
  confidence: number;
}

export type UnresolvedReason =
  | 'low-confidence'
  | 'ambiguous-candidates'
  | 'merge-conflict'
  | 'legality-conflict';

export interface UnresolvedField<T> {
  unresolved: true;
  reason: UnresolvedReason;
  candidates: Array<{ value: T; confidence: number }>;
  sources: Array<ResolvedField<T> & { sourceIndex: number }>;
}

export type Field<T> = ResolvedField<T> | UnresolvedField<T>;

export interface ConfirmedCharacter {
  id: string;
  insight: 0 | 1 | 2 | 3;
  level: number;
  portray: 0 | 1 | 2 | 3 | 4 | 5;
  /** null 代表使用目標站預設外觀。 */
  variant: string | null;
}

export interface ConfirmedPsychube {
  psychubeId: string;
  amplification: 1 | 2 | 3 | 4 | 5;
}

/** Normalized image coordinates; a candidate frame may exceed 0..1 before viewport cropping. */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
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

/** Candidate geometry only; inferred full-card frame that may exceed the image bounds. */
export interface CardFrame {
  sourceIndex: number;
  frame: Rect;
}

export interface Thresholds {
  reliable: number;
  margin: number;
}

/** 卡寬單位（WU）矩形：x／w 為卡寬比例，yFromBottom 為距卡框底緣的卡寬倍數。 */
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

/** Legacy Lv-text calibration retained in geometry.json for diagnostics. */
export interface AnchorCalibration {
  xCenterRatio: number;
  xTolerance: number;
  widthRatio: number;
  yBotWU: number;
  heightWU: number;
}

export interface CharacterRoi {
  insight: CardWidthRect;
  level: CardWidthRect;
  name: CardWidthRect;
  portray: CardWidthRect;
  characterArea: CardWidthRect;
}

/** geometry.json 的型別鏡射。 */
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
