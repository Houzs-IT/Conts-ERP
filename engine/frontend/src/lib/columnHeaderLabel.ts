const MINOR_WORDS = new Set([
  "a", "an", "and", "at", "by", "for", "from", "in", "of", "on", "or", "per", "the", "to", "vs", "via", "x",
]);
const UNITS = new Set(["sqm", "sqft", "kg", "g", "cm", "mm", "km", "pcs", "hrs", "mins"]);

export function headerLabel(label: string): string {
  const words = label.replace(/_/g, " ").split(" ");
  let seenWord = false;
  return words
    .map((word) => {
      const m = /^([^A-Za-z0-9]*)([A-Za-z0-9].*)$/.exec(word);
      if (!m) return word;
      const [, lead, rest] = m;
      const first = !seenWord;
      seenWord = true;
      if (/[A-Z]/.test(rest)) return word;
      if (!first && !lead && MINOR_WORDS.has(rest.toLowerCase())) return word;
      if (!first && UNITS.has(rest.replace(/[^a-z]/g, ""))) return word;
      return lead + rest.charAt(0).toUpperCase() + rest.slice(1);
    })
    .join(" ");
}
