import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { invoke } from "@tauri-apps/api/core";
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

  // 延迟查询开机自启状态：避免给首屏渲染路径增加额外失败点
  useEffect(() => {
    const timer = setTimeout(() => {
      invoke<boolean>("get_autostart")
        .then(setAutostartState)
        .catch(() => setAutostartState(false));
    }, 600);
    return () => clearTimeout(timer);
  }, []);

  const value = useMemo<SettingsValue>(
    () => ({
      lang,
      setLang: setLangState,
      theme,
      setTheme: setThemeState,
      autostart,
      setAutostart: async (v: boolean) => {
        await invoke("set_autostart", { enabled: v });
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
