export type TypeTab = "all" | "works_pod" | "furniture" | "loose";
export const DO_TYPE_TABS: Array<[TypeTab, string]> = [
  ["all", "All types"], ["works_pod", "Works POD"], ["furniture", "Furniture and Built-in"], ["loose", "Loose items"],
];

export type StatusTab = "all" | "draft" | "loaded" | "dispatched" | "in_transit" | "delivered" | "invoiced" | "on_hold" | "cancelled";

const STATUS_TONE: Record<
  string,
  { tone: "success" | "warning" | "error" | "neutral"; label: string; bucket: StatusTab }
> = {
  draft:       { tone: "warning", label: "Draft delivery", bucket: "draft" },
  loaded:      { tone: "warning", label: "Confirmed",   bucket: "loaded" },
  dispatched:  { tone: "warning", label: "Loaded",      bucket: "dispatched" },
  in_transit:  { tone: "warning", label: "In transit",  bucket: "in_transit" },
  signed:      { tone: "success", label: "Delivered",   bucket: "delivered" },
  delivered:   { tone: "success", label: "Delivered",   bucket: "delivered" },
  invoiced:    { tone: "success", label: "Invoiced",    bucket: "invoiced" },
  completed:   { tone: "success", label: "Completed",   bucket: "delivered" },
  cancelled:   { tone: "error",   label: "Cancelled",   bucket: "cancelled" },
  cancel:      { tone: "error",   label: "Cancelled",   bucket: "cancelled" },
};

export const statusFor = (
  s: string | null | undefined,
): { tone: "success" | "warning" | "error" | "neutral"; label: string; bucket: StatusTab } =>
  STATUS_TONE[(s || "").toLowerCase()] ?? {
    tone: "neutral",
    label: s || "—",
    bucket: "draft",
  };

export const doCancellableStatus = (status: string | null | undefined): boolean => {
  const s = String(status ?? "").toUpperCase();
  return s !== "CANCELLED" && s !== "INVOICED";
};
