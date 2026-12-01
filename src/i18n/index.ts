import { ar } from "./ar";
import { de } from "./de";
import { en, type MessageKey } from "./en";
import { es } from "./es";
import { fr } from "./fr";
import { hi } from "./hi";
import { ja } from "./ja";
import { pt } from "./pt";
import { ru } from "./ru";
import { zhCN } from "./zh-CN";

export type Lang = "en" | "zh-CN" | "es" | "hi" | "ar" | "pt" | "ru" | "ja" | "de" | "fr";

export interface LanguageOption {
  code: Lang;
  /** 英文名，便于跨语言识别 */
  label: string;
  /** 本地写法 */
  native: string;
  rtl?: boolean;
}

/**
 * 按「母语使用人数」与「国际覆盖范围」两个维度选取的 10 种常用语言。
 * 默认英文（国际通用度最高）。
 */
export const LANGUAGES: LanguageOption[] = [
  { code: "en", label: "English", native: "English" },
  { code: "zh-CN", label: "Chinese (Simplified)", native: "简体中文" },
  { code: "es", label: "Spanish", native: "Español" },
  { code: "hi", label: "Hindi", native: "हिन्दी" },
  { code: "ar", label: "Arabic", native: "العربية", rtl: true },
  { code: "pt", label: "Portuguese", native: "Português" },
  { code: "ru", label: "Russian", native: "Русский" },
  { code: "ja", label: "Japanese", native: "日本語" },
  { code: "de", label: "German", native: "Deutsch" },
  { code: "fr", label: "French", native: "Français" },
];

export const MESSAGES: Record<Lang, Record<MessageKey, string>> = {
  en,
  "zh-CN": zhCN,
  es,
  hi,
  ar,
  pt,
  ru,
  ja,
  de,
  fr,
};

export function translate(lang: Lang, key: MessageKey): string {
  return MESSAGES[lang]?.[key] ?? en[key] ?? key;
}

export type { MessageKey };
