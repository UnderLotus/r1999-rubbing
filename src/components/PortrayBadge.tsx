import { cx } from "../utils/design";

export function PortrayBadge({
  portray,
  className,
}: {
  portray: number;
  className?: string;
}): React.JSX.Element | null {
  if (portray <= 0) return null;
  return (
    <span
      className={cx("portray-badge", className)}
      role="img"
      aria-label={`P${portray}`}
    >
      {[1, 2, 3, 4, 5].map((value) => (
        <span
          key={value}
          className={cx(
            "portray-badge__segment",
            value <= portray && "is-lit",
          )}
        />
      ))}
    </span>
  );
}
