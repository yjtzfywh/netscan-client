import { useState } from "react";
import { LANGUAGES, type Lang } from "./i18n";
import { useSettings, type ThemeMode } from "./settings";

const THEME_KEYS: {
  value: ThemeMode;
  key: "settings.themeLight" | "settings.themeDark" | "settings.themeSystem";
}[] = [
  { value: "light", key: "settings.themeLight" },
  { value: "dark", key: "settings.themeDark" },
  { value: "system", key: "settings.themeSystem" },
];

export default function SettingsPanel() {
  const { t, lang, setLang, theme, setTheme, autostart, setAutostart } = useSettings();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const toggleAutostart = async (v: boolean) => {
    setBusy(true);
    setError(null);
    try {
      await setAutostart(v);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="panel">
      <div className="panel-head">
        <div>
          <h2>{t("settings.title")}</h2>
          <p className="subtitle">{t("settings.subtitle")}</p>
        </div>
      </div>

      <div className="settings-grid">
        <div className="setting-item">
          <label htmlFor="set-lang">{t("settings.language")}</label>
          <select
            id="set-lang"
            value={lang}
            onChange={(e) => setLang(e.target.value as Lang)}
          >
            {LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>
                {l.native} — {l.label}
              </option>
            ))}
          </select>
        </div>

        <div className="setting-item">
          <label>{t("settings.theme")}</label>
          <div className="segmented">
            {THEME_KEYS.map((item) => (
              <button
                key={item.value}
                className={theme === item.value ? "seg-btn active" : "seg-btn"}
                onClick={() => setTheme(item.value)}
              >
                {t(item.key)}
              </button>
            ))}
          </div>
        </div>

        <div className="setting-item">
          <label htmlFor="set-autostart">{t("settings.autostart")}</label>
          <label className="switch-row">
            <input
              id="set-autostart"
              type="checkbox"
              checked={autostart}
              disabled={busy}
              onChange={(e) => void toggleAutostart(e.target.checked)}
            />
            <span className="hint">{t("settings.autostartHint")}</span>
          </label>
        </div>
      </div>

      {error && <div className="alert error">{error}</div>}

      <div className="alert info">{t("settings.trayHint")}</div>
      <p className="hint">{t("settings.translationNote")}</p>
    </section>
  );
}
