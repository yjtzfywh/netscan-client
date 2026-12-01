import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { disable, enable, isEnabled } from "@tauri-apps/plugin-autostart";
import { LANGUAGES, translate, type Lang, type MessageKey } from "./i18n";

export type ThemeMode = "light" | "dark" | "system";

interface SettingsValue {
  lang: Lang;
  setLang: (l: Lang) => void;
  theme: ThemeMode;
  setTheme: (t: ThemeMode) => void;
  autostart: boolean;
  setAutostart: (v: boolean) => Promise<void>;
  t: (k: MessageKey) => string;
}

const Ctx = createContext<SettingsValue | null>(null);

function readLang(): Lang {
  const saved = localStorage.getItem("netscan-lang");
  if (saved && LANGUAGES.some((l) => l.code === saved)) {
    return saved as Lang;
  }
  // 首次启动默认英文（需求指定）
  return "en";
}

function readTheme(): ThemeMode {
  const saved = localStorage.getItem("netscan-theme");
  return saved === "light" || saved === "dark" || saved === "system" ? saved : "system";
}

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(readLang);
  const [theme, setThemeState] = useState<ThemeMode>(readTheme);
  const [autostart, setAutostartState] = useState(false);

  // 主题：跟随系统时监听系统配色
  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const resolved = theme === "system" ? (mq.matches ? "dark" : "light") : theme;
      document.documentElement.setAttribute("data-theme", resolved);
    };
    apply();
    localStorage.setItem("netscan-theme", theme);
    if (theme === "system") {
      mq.addEventListener("change", apply);
      return () => mq.removeEventListener("change", apply);
    }
    return undefined;
  }, [theme]);

  // 语言：同步 html lang / dir（阿拉伯语为 RTL）
  useEffect(() => {
    document.documentElement.lang = lang;
    const rtl = LANGUAGES.find((l) => l.code === lang)?.rtl === true;
    document.documentElement.dir = rtl ? "rtl" : "ltr";
    localStorage.setItem("netscan-lang", lang);
  }, [lang]);

  // 读取当前开机自启状态（浏览器环境会失败，忽略即可）
  useEffect(() => {
    void isEnabled()
      .then(setAutostartState)
      .catch(() => setAutostartState(false));
  }, []);

  const value = useMemo<SettingsValue>(
    () => ({
      lang,
      setLang: setLangState,
      theme,
      setTheme: setThemeState,
      autostart,
      setAutostart: async (v: boolean) => {
        if (v) {
          await enable();
        } else {
          await disable();
        }
        setAutostartState(v);
      },
      t: (k: MessageKey) => translate(lang, k),
    }),
    [lang, theme, autostart],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSettings(): SettingsValue {
  const v = useContext(Ctx);
  if (!v) {
    throw new Error("useSettings must be used within SettingsProvider");
  }
  return v;
}
