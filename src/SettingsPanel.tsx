import { useState } from "react";
import { LANGUAGES, type Lang } from "./i18n";
import { useSettings, type CloseBehavior, type ThemeMode } from "./settings";

const THEME_KEYS: {
  value: ThemeMode;
  key: "settings.themeLight" | "settings.themeDark" | "settings.themeSystem";
}[] = [
  { value: "light", key: "settings.themeLight" },
  { value: "dark", key: "settings.themeDark" },
  { value: "system", key: "settings.themeSystem" },
];

const CLOSE_KEYS: {
  value: CloseBehavior;
  key: "settings.closeQuit" | "settings.closeMinimize";
}[] = [
  { value: "quit", key: "settings.closeQuit" },
  { value: "minimize", key: "settings.closeMinimize" },
];

export default function SettingsPanel() {
  const { t, lang, setLang, theme, setTheme, autostart, setAutostart, closeBehavior, setCloseBehavior } =
    useSettings();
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
          <label>{t("settings.closeBehavior")}</label>
          <div className="segmented">
            {CLOSE_KEYS.map((item) => (
              <button
                key={item.value}
                className={closeBehavior === item.value ? "seg-btn active" : "seg-btn"}
                onClick={() => setCloseBehavior(item.value)}
              >
                {t(item.key)}
              </button>
            ))}
          </div>
          <span className="hint">{t("settings.closeBehaviorHint")}</span>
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
