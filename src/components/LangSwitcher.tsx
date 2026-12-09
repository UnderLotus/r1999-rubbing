import { getUiText } from "../i18n/ui";
import {
  SCREENSHOT_LANGUAGES,
  type ScreenshotLanguage,
} from "../recognition/languages";

export function LangSwitcher({
  value,
  onChange,
}: {
  value: ScreenshotLanguage;
  onChange: (language: ScreenshotLanguage) => void;
}): React.JSX.Element {
  return (
    <div
      className="lang-switcher"
      role="group"
      aria-label={getUiText(value, "langSwitcher")}
    >
      {SCREENSHOT_LANGUAGES.map(({ code, label }) => (
        <button
          key={code}
          type="button"
          data-active={value === code}
          aria-pressed={value === code}
          onClick={() => onChange(code)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
