import { AiApprovalsSection, AiAppsSection } from "../pages/AiActions";

/** The phone page of the person's AI changes waiting for Approve and their connected AI apps: the computer's own lists. */
export function MobileAiActions({ onBack }: { onBack: () => void }) {
  return (
    <div className="hz-m" style={{ position: "relative", display: "flex", flexDirection: "column", height: "100%", background: "var(--app-bg)" }}>
      <header className="hdr">
        <div className="hdr-row">
          <button type="button" className="back" onClick={onBack}>
            <span className="chev">‹</span> Back
          </button>
          <span className="eyebrow">AI Connector</span>
        </div>
        <div className="hdr-row" style={{ marginTop: 2 }}>
          <div className="scr-title">AI Approvals</div>
        </div>
      </header>
      <div className="scroll space-y-3" style={{ padding: "12px 14px 32px" }}>
        <AiApprovalsSection />
        <AiAppsSection />
      </div>
    </div>
  );
}
