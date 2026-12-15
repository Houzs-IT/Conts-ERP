import { cn } from "./kit";

export const FIELD_LABEL = "flex min-w-0 flex-col gap-1 text-copy font-medium text-ink";
export const FIELD_BOX = "tap h-8 rounded-md border border-line bg-card px-3 text-copy font-normal text-ink placeholder:text-muted-ink focus:border-primary focus:outline-none";
export const FIELD_HINT = "text-meta font-normal text-muted-ink";
export const LABEL_ROW = "inline-flex items-center gap-1.5";
export const BTN = "tap inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-full border border-line bg-card px-3.5 text-copy font-medium text-ink hover:bg-muted disabled:opacity-50";
export const ICON_BTN = "inline-flex min-h-11 min-w-11 items-center justify-center rounded-full text-ink-2 hover:bg-muted";
export const CHIP = "tap inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-meta font-medium";
export const chip = (on: boolean) => cn(CHIP, on ? "border-primary bg-primary-soft text-primary-ink" : "border-line bg-card text-ink");
