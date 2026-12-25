import { Link, useLocation, useNavigate } from "react-router-dom";
import { ShieldOff, ArrowLeft, Home } from "lucide-react";
import { Button } from "../components/Button";
import { ALL_NAV_TABS, type NavTab } from "../components/Sidebar";

/** The menu's own name for this address (the deepest entry it sits under), or "" when the menu has none. */
function menuName(tabs: readonly NavTab[], path: string): string {
  let best: { to: string; label: string } | null = null;
  const walk = (list: readonly NavTab[]) => {
    for (const t of list) {
      const to = t.to?.split("?")[0];
      if (to && to !== "/" && (path === to || path.startsWith(`${to}/`)) && (!best || to.length > (best as { to: string }).to.length)) best = { to, label: t.label };
      if (t.children) walk(t.children);
    }
  };
  walk(tabs);
  return (best as { label: string } | null)?.label ?? "";
}

/**
 * Generic access-denied / error page. Renders inline (URL unchanged)
 * when a route's PageGuard rejects the user, or when a handler wants
 * to surface a hard "no" without sending them home silently.
 *
 * Three modes via props:
 *   - default                 → "Access denied"
 *   - kind="forbidden"        → 403-flavoured copy
 *   - kind="not-found"        → 404-flavoured copy (use from generic
 *                                error boundaries / catch-all routes)
 */
export function Forbidden({
  kind = "forbidden",
  reason,
}: {
  kind?: "forbidden" | "not-found";
  /** Page key the guard rejected (e.g. "projects.finances"). Never shown. */
  page?: string;
  /** Optional override for the body copy. */
  reason?: string;
}) {
  const navigate = useNavigate();
  const location = useLocation();

  const isForbidden = kind === "forbidden";
  const name = menuName(ALL_NAV_TABS, location.pathname);
  const headline = isForbidden ? (name ? `You cannot open ${name}` : "You cannot open this page") : "We could not find this page";
  const body =
    reason ??
    (isForbidden
      ? "Ask your manager or an administrator for access."
      : "The link may be mistyped, or the page has moved. Go back, or open the dashboard.");

  return (
    <div className="flex min-h-[70vh] items-center justify-center px-4 py-12">
      <div className="w-full max-w-md text-center">
        <div className="mx-auto mb-5 inline-flex h-14 w-14 items-center justify-center rounded-full border border-border bg-surface text-ink-muted">
          <ShieldOff size={26} strokeWidth={1.5} />
        </div>
        <h1 className="font-display text-[24px] font-extrabold tracking-tight text-ink">
          {headline}
        </h1>
        <p className="mt-2 text-[13px] leading-relaxed text-ink-secondary">
          {body}
        </p>
        <div className="mt-6 flex items-center justify-center gap-2">
          <Button
            variant="secondary"
            icon={<ArrowLeft size={14} />}
            onClick={() => {
              // If we have history, go back; otherwise fall through to /
              if (window.history.length > 1) navigate(-1);
              else navigate("/", { replace: true });
            }}
          >
            Go back
          </Button>
          <Link to="/">
            <Button variant="primary" icon={<Home size={14} />}>
              Dashboard
            </Button>
          </Link>
        </div>
      </div>
    </div>
  );
}
