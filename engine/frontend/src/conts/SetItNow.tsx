import { Link } from "react-router-dom";
import { setupPageOf } from "./setupPages";

/** "Set it now" beside a refusal that a setup page clears, opening that page; nothing for any other failure. */
export function SetItNow({ err }: { err: unknown }) {
  const page = setupPageOf(err);
  if (!page) return null;
  return (
    <Link to={page.to} title={`Open ${page.name}`} style={{ color: "inherit", fontWeight: 700, textDecoration: "underline", whiteSpace: "nowrap" }}>
      Set it now
    </Link>
  );
}
