export function variantCategoryOf(category: string | null | undefined, subCategory: string | null | undefined): string {
  const sub = String(subCategory ?? "").toUpperCase();
  if (String(category ?? "").toUpperCase() === "FURNITURE" && (sub === "SOFA" || sub === "BEDFRAME")) return sub;
  if (String(category ?? "").toUpperCase() === "SOFT" && sub === "CURTAIN_BLINDS") return "CURTAIN";
  return String(category ?? "");
}
