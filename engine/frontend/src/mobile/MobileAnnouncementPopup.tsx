import { useAnnouncementBanner, bannerSecondaryKind } from "../components/useAnnouncementBanner";
import { Attachments } from "./MobileAnnouncementMedia";
import { AnnouncementRichBody } from "../components/AnnouncementRichBody";
import { localizeAnnouncement, useMobileLang } from "./mobileI18n";
import { formatDate } from "../lib/utils";
import "./mobile.css";

const CAT_LABEL: Record<string, string> = {
  GENERAL: "General",
  WARNING: "Warning",
  SOP: "SOP",
  LEARNING: "Learning",
};
const CAT_COLOR: Record<string, string> = {
  GENERAL: "#475569",
  WARNING: "#b45309",
  SOP: "#0e7490",
  LEARNING: "#7a5c86",
};

export function MobileAnnouncementPopup({ onOpenList }: {
  onOpenList: () => void;
}) {
  const { current, mustAcknowledge, ack, dismissSession, hideForNavigation } =
    useAnnouncementBanner({
      scope: "human",
      pollMs: 30_000,
    });
  const lang = useMobileLang();

  if (!current) return null;

  const category = current.category ?? "GENERAL";
  const col = CAT_COLOR[category] ?? CAT_COLOR.GENERAL;
  const loc = localizeAnnouncement(current, lang);
  const secondaryIsView = bannerSecondaryKind(category) === "view";

  const secondary = () => {
    if (secondaryIsView) {
      hideForNavigation(current);
      onOpenList();
      return;
    }
    dismissSession(current);
  };

  return (
    <div
      className="hz-m sheet-bd"
      role="dialog"
      aria-modal="true"
      aria-label="New announcement"
      onClick={(e) => {
        if (e.target === e.currentTarget && !mustAcknowledge) dismissSession(current);
      }}
    >
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        <div className="grab" />
        <div className="sheet-head">
          <div style={{ minWidth: 0 }}>
            <div className="ey" style={{ color: col }}>{CAT_LABEL[category] ?? "Notice"}</div>
            <div style={{ fontSize: 16, fontWeight: 800, color: "var(--ink)", marginTop: 2, lineHeight: 1.3 }}>
              {loc.title}
            </div>
            {current.createdAt && (
              <div style={{ fontSize: 11, color: "var(--mut2)", marginTop: 4 }}>{formatDate(current.createdAt)}</div>
            )}
          </div>
          {!mustAcknowledge && (
            <button className="sheet-x" onClick={() => dismissSession(current)} aria-label="Dismiss">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M6 6l12 12M18 6 6 18" /></svg>
            </button>
          )}
        </div>
        <div className="sheet-scroll" style={{ gap: 12 }}>
          <AnnouncementRichBody html={loc.bodyHtml} text={loc.body} annId={current.id} style={{ fontSize: 13.5, lineHeight: 1.7, color: "#414539" }} />
          <Attachments ann={current} />
        </div>
        <footer className="sheet-foot">
          {mustAcknowledge ? (
            <span style={{ flex: 1, fontSize: 11.5, fontWeight: 600, color: "var(--mut2)" }}>
              This notice requires acknowledgement
            </span>
          ) : (
            <button
              type="button"
              className="btn-ghost"
              style={{ flex: 1 }}
              onClick={secondary}
            >
              {secondaryIsView ? "View details" : "Later"}
            </button>
          )}
          <button
            type="button"
            className="btn"
            style={{ flex: 1 }}
            onClick={() => void ack(current)}
          >
            Got it
          </button>
        </footer>
      </div>
    </div>
  );
}
