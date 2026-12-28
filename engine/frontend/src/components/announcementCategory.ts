import {
  AlertTriangle,
  BookOpen,
  Megaphone,
  ShieldCheck,
  type LucideIcon,
} from "lucide-react";

export type AnnouncementCategory = "GENERAL" | "WARNING" | "SOP" | "LEARNING";

export type CategoryMeta = {
  label: string;
  Icon: LucideIcon;
  pillCls: string;
  railCls: string;
  solidCls: string;
  borderCls: string;
  textCls: string;
  chipCls: string;
  ctaLabel: string;
};

export const CATEGORY_META: Record<AnnouncementCategory, CategoryMeta> = {
  GENERAL: {
    label: "Notice",
    Icon: Megaphone,
    pillCls: "bg-primary-soft text-primary-ink",
    railCls: "bg-primary",
    solidCls: "bg-primary text-white hover:bg-primary/90",
    borderCls: "border-primary",
    textCls: "text-primary",
    chipCls: "bg-primary-soft text-primary",
    ctaLabel: "Got it",
  },
  WARNING: {
    label: "Warning",
    Icon: AlertTriangle,
    pillCls: "bg-err-bg text-err",
    railCls: "bg-err",
    solidCls: "bg-err text-white hover:bg-err/90",
    borderCls: "border-err",
    textCls: "text-err",
    chipCls: "bg-err-bg text-err",
    ctaLabel: "Got it",
  },
  SOP: {
    label: "SOP",
    Icon: ShieldCheck,
    pillCls: "bg-accent-soft text-accent",
    railCls: "bg-accent",
    solidCls: "bg-accent text-white hover:bg-accent/90",
    borderCls: "border-accent",
    textCls: "text-accent",
    chipCls: "bg-accent-soft text-accent",
    ctaLabel: "Acknowledge",
  },
  LEARNING: {
    label: "Learning",
    Icon: BookOpen,
    pillCls: "bg-learning text-white",
    railCls: "bg-learning",
    solidCls: "bg-learning text-white hover:bg-learning/90",
    borderCls: "border-learning",
    textCls: "text-learning",
    chipCls: "bg-learning/15 text-learning",
    ctaLabel: "Watch",
  },
};

export const CATEGORY_ORDER: AnnouncementCategory[] = [
  "WARNING",
  "SOP",
  "LEARNING",
  "GENERAL",
];

export function readCategory(v: unknown): AnnouncementCategory {
  return v === "WARNING" || v === "SOP" || v === "LEARNING" ? v : "GENERAL";
}

export function categoryOf(a: { category?: AnnouncementCategory | null }): AnnouncementCategory {
  return a.category ?? "GENERAL";
}

export function categoryRequiresAck(category: AnnouncementCategory): boolean {
  return category === "WARNING" || category === "SOP";
}

export function requiresAcknowledgement(a: {
  category?: AnnouncementCategory | null;
  requireAck?: boolean | null;
}): boolean {
  if (typeof a.requireAck === "boolean") return a.requireAck;
  return categoryRequiresAck(categoryOf(a));
}

export const CATEGORY_DOC_TYPE: Record<AnnouncementCategory, string> = {
  WARNING: "WARN",
  SOP: "SOP",
  GENERAL: "NTC",
  LEARNING: "ANN",
};
export function docTypeForCategory(category: AnnouncementCategory, offered: ReadonlyArray<{ code: string }>): string {
  const want = CATEGORY_DOC_TYPE[category];
  return offered.some((t) => t.code === want) ? want : "ANN";
}
