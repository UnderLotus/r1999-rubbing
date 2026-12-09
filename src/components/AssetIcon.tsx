import { useMemo, useState } from "react";
import {
  assetSrc,
  characterAssetPath,
  psychubeAssetPath,
} from "../utils/assets";

/** 角色（正方形）或心相圖示，載入失敗時退回縮寫佔位。 */
export function AssetIcon(props: {
  kind: "character" | "psychube";
  id: string;
  alt: string;
  className?: string;
  loading?: "eager" | "lazy";
}): React.JSX.Element {
  const { kind, id, alt, className, loading = "lazy" } = props;
  const src = useMemo(
    () =>
      assetSrc(
        kind === "character" ? characterAssetPath(id) : psychubeAssetPath(id),
      ),
    [kind, id],
  );
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  if (failedSrc === src) {
    return (
      <span
        className={className}
        role={alt ? "img" : undefined}
        aria-label={alt || undefined}
        aria-hidden={alt ? undefined : true}
        style={{
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          width: "100%",
          height: "100%",
          background: "var(--surface-dark)",
          color: "var(--ink-muted)",
          fontSize: 10,
        }}
      >
        {alt.slice(0, 2)}
      </span>
    );
  }
  return (
    <img
      className={className}
      src={src}
      alt={alt}
      loading={loading}
      decoding="async"
      onError={() => setFailedSrc(src)}
      style={{
        width: "100%",
        height: "100%",
        objectFit: kind === "psychube" ? "contain" : "cover",
      }}
    />
  );
}
