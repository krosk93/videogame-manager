import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { en } from "./locales/en";
import { es } from "./locales/es";

export type Language = "ca" | "es" | "en";
type Vars = Record<string, string | number>;

const STORAGE_KEY = "vgm.lang";
const LOCALES: Record<Language, string> = {
  ca: "ca-ES",
  es: "es-ES",
  en: "en-GB",
};

const DICTIONARIES: Record<Exclude<Language, "ca">, Record<string, string>> = { es, en };

// Internal token labels shown in Catalan but translated differently for ca.
const CA_OVERRIDES: Record<string, string> = {
  Other: "Altres",
};

export const LANGUAGES: Array<{ value: Language; label: string }> = [
  { value: "ca", label: "Català" },
  { value: "es", label: "Español" },
  { value: "en", label: "English" },
];

function detectLanguage(): Language {
  if (typeof window === "undefined") return "ca";
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    if (stored === "ca" || stored === "es" || stored === "en") return stored;
  } catch {
    // Ignore unavailable localStorage.
  }
  const nav = (navigator.language || "ca").toLowerCase();
  if (nav.startsWith("es")) return "es";
  if (nav.startsWith("en")) return "en";
  return "ca";
}

let activeLanguage: Language = detectLanguage();

function interpolate(template: string, vars?: Vars): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key]) : match,
  );
}

export function translateText(
  key: string,
  vars?: Vars,
  language: Language = activeLanguage,
): string {
  if (language === "ca") return interpolate(CA_OVERRIDES[key] ?? key, vars);
  const template = DICTIONARIES[language][key] ?? key;
  return interpolate(template, vars);
}

export function localeFor(language: Language): string {
  return LOCALES[language];
}

function parseDateValue(value: string | number | Date): Date | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const date = new Date(`${value}T00:00:00`);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

interface I18nContextValue {
  language: Language;
  setLanguage: (language: Language) => void;
  t: (key: string, vars?: Vars) => string;
  formatNumber: (value: number, options?: Intl.NumberFormatOptions) => string;
  formatDate: (value: string | number | Date, options?: Intl.DateTimeFormatOptions) => string;
  formatDateTime: (value: string | number | Date) => string;
  formatMoney: (cents: number, currency?: string) => string;
}

const fallback: I18nContextValue = {
  language: "ca",
  setLanguage: () => {},
  t: (key, vars) => translateText(key, vars, "ca"),
  formatNumber: (value, options) => new Intl.NumberFormat("ca-ES", options).format(value),
  formatDate: (value, options = { dateStyle: "medium" }) => {
    const date = parseDateValue(value);
    return date ? new Intl.DateTimeFormat("ca-ES", options).format(date) : String(value);
  },
  formatDateTime: (value) => {
    const date = parseDateValue(value);
    return date
      ? new Intl.DateTimeFormat("ca-ES", { dateStyle: "medium", timeStyle: "short" }).format(date)
      : String(value);
  },
  formatMoney: (cents, currency = "USD") => {
    try {
      return new Intl.NumberFormat("ca-ES", {
        style: "currency",
        currency: currency || "USD",
        currencyDisplay: "code",
      }).format(cents / 100);
    } catch {
      return `${(cents / 100).toFixed(2)} ${currency || "USD"}`;
    }
  },
};

const I18nContext = createContext<I18nContextValue>(fallback);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [language, setLanguageState] = useState<Language>(() => {
    const initial = detectLanguage();
    activeLanguage = initial;
    return initial;
  });

  useEffect(() => {
    activeLanguage = language;
    document.documentElement.lang = language;
  }, [language]);

  const setLanguage = useCallback((next: Language) => {
    activeLanguage = next;
    setLanguageState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Ignore unavailable localStorage.
    }
  }, []);

  const value = useMemo<I18nContextValue>(() => {
    const locale = LOCALES[language];
    const t = (key: string, vars?: Vars) => translateText(key, vars, language);
    return {
      language,
      setLanguage,
      t,
      formatNumber: (num, options) => new Intl.NumberFormat(locale, options).format(num),
      formatDate: (value, options = { dateStyle: "medium" }) => {
        const date = parseDateValue(value);
        return date ? new Intl.DateTimeFormat(locale, options).format(date) : String(value);
      },
      formatDateTime: (value) => {
        const date = parseDateValue(value);
        return date
          ? new Intl.DateTimeFormat(locale, {
              dateStyle: "medium",
              timeStyle: "short",
            }).format(date)
          : String(value);
      },
      formatMoney: (cents, currency = "USD") => {
        try {
          return new Intl.NumberFormat(locale, {
            style: "currency",
            currency: currency || "USD",
            currencyDisplay: "code",
          }).format(cents / 100);
        } catch {
          return `${(cents / 100).toFixed(2)} ${currency || "USD"}`;
        }
      },
    };
  }, [language, setLanguage]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}

export function LanguageSwitcher({ floating = false }: { floating?: boolean }) {
  const { language, setLanguage, t } = useI18n();
  return (
    <label className={`lang-switcher ${floating ? "floating" : ""}`}>
      <span className="sr-only">{t("Idioma")}</span>
      <select
        className="input input--compact lang-select"
        value={language}
        onChange={(event) => setLanguage(event.target.value as Language)}
        aria-label={t("Idioma")}
        title={t("Idioma")}
      >
        {LANGUAGES.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}
