import { Fragment, type ReactNode } from "react";
import { splitHighlight } from "./utils";

export function HighlightedText({
  text,
  query,
  className,
}: {
  text: string | null | undefined;
  query: string | null | undefined;
  className?: string;
}): ReactNode {
  const segments = splitHighlight(text, query);
  const defaultStyle = className
    ? undefined
    : { background: "transparent", color: "inherit", fontWeight: 700 };
  return (
    <>
      {segments.map((seg, i) =>
        seg.match ? (
          <mark key={i} className={className} style={defaultStyle}>
            {seg.text}
          </mark>
        ) : (
          <Fragment key={i}>{seg.text}</Fragment>
        ),
      )}
    </>
  );
}
