import { useCallback, useEffect, useSyncExternalStore } from "react";

export const MOBILE_LANGS = ["en", "ms", "zh", "bn"] as const;
export const OFFERED_MOBILE_LANGS: readonly MobileLang[] = ["en", "ms", "bn"];
export type MobileLang = (typeof MOBILE_LANGS)[number];

const STORAGE_KEY = "houzs.mobile.lang";

const listeners = new Set<() => void>();
let volatileLang: MobileLang | null = null;
function emit() {
  for (const fn of listeners) fn();
}

function isMobileLang(v: unknown): v is MobileLang {
  return (MOBILE_LANGS as readonly unknown[]).includes(v);
}

function readStoredLang(): MobileLang {
  if (volatileLang !== null) return volatileLang;
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    if (isMobileLang(v) && v !== "zh") return v;
    if (v !== null) localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* private mode / storage disabled — fall through to English */
  }
  return volatileLang ?? "en";
}

export function setMobileLang(lang: MobileLang) {
  volatileLang = lang;
  try {
    localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    /* ignore — the in-memory emit below still switches the live session */
  }
  emit();
}

export function useMobileLang(): MobileLang {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    readStoredLang,
    () => "en",
  );
}

export function getMobileLang(): MobileLang {
  return readStoredLang();
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key !== null && event.key !== STORAGE_KEY) return;
    volatileLang = null;
    emit();
  });
}

export const LANG_LABELS: Record<MobileLang, string> = {
  en: "English",
  ms: "Bahasa Malaysia",
  zh: "中文",
  bn: "বাংলা",
};

export const LANG_SUBLABELS: Record<MobileLang, string> = {
  en: "English",
  ms: "Malay",
  zh: "Chinese (Simplified)",
  bn: "Bengali (Bangladesh)",
};

type Dict = Record<string, Record<MobileLang, string>>;

const dict: Dict = {
  "lang.title": {
    en: "Language",
    ms: "Bahasa",
    zh: "语言",
    bn: "ভাষা",
  },
  "lang.hint": {
    en: "Saved on this device. Announcements show in this language when a translation is available.",
    ms: "Disimpan pada peranti ini. Pengumuman dipaparkan dalam bahasa ini apabila terjemahan tersedia.",
    zh: "保存在本设备。有译文时，公告将以此语言显示。",
    bn: "এই ডিভাইসে সংরক্ষিত। অনুবাদ থাকলে ঘোষণা এই ভাষায় দেখানো হবে।",
  },
  "lang.dateNote": {
    en: "Dates and amounts stay in the Malaysia format.",
    ms: "Tarikh dan jumlah kekal dalam format Malaysia.",
    zh: "日期与金额仍使用马来西亚格式。",
    bn: "তারিখ ও পরিমাণ মালয়েশিয়ার বিন্যাসেই থাকবে।",
  },

  "ann.title": {
    en: "Announcements",
    ms: "Pengumuman",
    zh: "公告",
    bn: "ঘোষণা",
  },
  "ann.autoTranslated": {
    en: "Auto-translated",
    ms: "Diterjemah automatik",
    zh: "自动翻译",
    bn: "স্বয়ংক্রিয়ভাবে অনূদিত",
  },
  "ann.showOriginal": {
    en: "Show original",
    ms: "Tunjuk asal",
    zh: "查看原文",
    bn: "মূল লেখা দেখুন",
  },
  "ann.showTranslated": {
    en: "Show translation",
    ms: "Tunjuk terjemahan",
    zh: "查看译文",
    bn: "অনুবাদ দেখুন",
  },
  "ann.noTranslation": {
    en: "No translation available — showing the original.",
    ms: "Tiada terjemahan — memaparkan teks asal.",
    zh: "暂无译文 —— 显示原文。",
    bn: "কোনো অনুবাদ নেই — মূল লেখা দেখানো হচ্ছে।",
  },
};

export function useT() {
  const lang = useMobileLang();
  return useCallback(
    (id: string): string => {
      const row = dict[id];
      if (!row) return id;
      return row[lang] || row.en || id;
    },
    [lang],
  );
}

export function useApplyHtmlLang() {
  const lang = useMobileLang();
  useEffect(() => {
    try {
      document.documentElement.setAttribute("lang", lang);
    } catch {
      /* ignore */
    }
  }, [lang]);
}

export type TranslationPair = { title: string; body: string; bodyHtml?: string };
export type AnnouncementTranslations = Partial<
  Record<MobileLang, TranslationPair | null | undefined>
> | null;

export type LocalizedAnnouncement = {
  title: string;
  body: string;
  bodyHtml: string | null;
  isTranslated: boolean;
  hasTranslation: boolean;
};

export function localizeAnnouncement(
  a: {
    title: string;
    body: string;
    bodyHtml?: string | null;
    translations?: AnnouncementTranslations;
  },
  lang: MobileLang,
): LocalizedAnnouncement {
  const original = { title: a.title, body: a.body, bodyHtml: a.bodyHtml ?? null };
  if (lang === "en") {
    return { ...original, isTranslated: false, hasTranslation: false };
  }

  const pair = a.translations?.[lang];
  const title = typeof pair?.title === "string" ? pair.title.trim() : "";
  const body = typeof pair?.body === "string" ? pair.body.trim() : "";

  const bodyOk = a.body.trim() ? Boolean(body) : true;
  if (!title || !bodyOk) {
    return { ...original, isTranslated: false, hasTranslation: false };
  }

  const bodyHtml =
    typeof pair?.bodyHtml === "string" && pair.bodyHtml.trim() ? pair.bodyHtml : null;
  return {
    title,
    body: a.body.trim() ? body : a.body,
    bodyHtml: a.body.trim() ? bodyHtml : null,
    isTranslated: true,
    hasTranslation: true,
  };
}
