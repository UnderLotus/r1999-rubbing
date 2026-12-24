import { getUiText } from "../i18n/ui";
import type { ScreenshotLanguage } from "../recognition/languages";
import { FLEET_URL, ROSTER_URL, RUBBING_URL } from "../utils/site-links";

export type SiteId = "roster" | "fleet" | "rubbing";

function ToolIcon({ id }: { id: SiteId }): React.JSX.Element {
  if (id === "roster") {
    return (
      <svg
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <rect width="7" height="7" x="3" y="3" rx="1" />
        <rect width="7" height="7" x="14" y="3" rx="1" />
        <rect width="7" height="7" x="14" y="14" rx="1" />
        <rect width="7" height="7" x="3" y="14" rx="1" />
      </svg>
    );
  }
  if (id === "fleet") {
    return (
      <svg
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
        <circle cx="9" cy="7" r="4" />
        <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
        <path d="M16 3.13a4 4 0 0 1 0 7.75" />
      </svg>
    );
  }
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3 7V5a2 2 0 0 1 2-2h2" />
      <path d="M17 3h2a2 2 0 0 1 2 2v2" />
      <path d="M21 17v2a2 2 0 0 1-2 2h-2" />
      <path d="M7 21H5a2 2 0 0 1-2-2v-2" />
      <path d="M7 12h10" />
    </svg>
  );
}

function ArrowUpRightIcon(): React.JSX.Element {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="related-tools__arrow"
      aria-hidden="true"
    >
      <path d="M7 7h10v10" />
      <path d="M7 17 17 7" />
    </svg>
  );
}

export function RelatedTools({
  lang,
  current = "rubbing",
}: {
  lang: ScreenshotLanguage;
  current?: SiteId;
}): React.JSX.Element {
  const t = (key: Parameters<typeof getUiText>[1]) => getUiText(lang, key);
  const items: Array<{ id: SiteId; label: string; href: string }> = [
    { id: "roster", label: t("toolRoster"), href: ROSTER_URL },
    { id: "fleet", label: t("toolFleet"), href: FLEET_URL },
    { id: "rubbing", label: t("toolRubbing"), href: RUBBING_URL },
  ];

  return (
    <nav className="related-tools">
      <span className="related-tools__label">{t("relatedToolsLabel")}</span>
      <div className="related-tools__list">
        {items.map(({ id, label, href }) =>
          id === current ? (
            <span
              key={id}
              className="related-tools__item related-tools__item--current"
              aria-current="page"
              title={t("currentSite")}
            >
              <ToolIcon id={id} />
              <span>{label}</span>
            </span>
          ) : (
            <a
              key={id}
              className="related-tools__item"
              href={href}
              target="_blank"
              rel="noopener noreferrer"
            >
              <ToolIcon id={id} />
              <span>{label}</span>
              <ArrowUpRightIcon />
            </a>
          ),
        )}
      </div>
    </nav>
  );
}
