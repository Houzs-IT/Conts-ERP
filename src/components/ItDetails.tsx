/** The setup words for IT (key names, where they are set), folded away so the owner reads only what to ask for
 *  (walk W8-27: Integrations told the owner to add CHANNEX_API_KEY in Cloudflare). */
export function ItDetails({ text }: { text?: string | null }) {
  if (!text) return null;
  return (
    <details className="text-meta text-muted-ink">
      <summary className="cursor-pointer w-fit">Details for IT</summary>
      <p className="m-0 mt-1 [text-wrap:pretty]">{text}</p>
    </details>
  );
}
