// Conts only: the renovation sales documents (quotations, their sales orders, variation orders, package
// templates, terms and letterheads) on a phone. The owner wants the same functions as on a computer (14 Oct
// 2026), and the desktop screens already lay themselves out for a narrow window, so the phone mounts those
// very screens under their own addresses instead of keeping a second copy that would drift from them.
import { Suspense } from "react";
import { lazyPage as lazy } from "../conts/pageTiming";
import { Navigate, Route, Routes } from "react-router-dom";
import Scm2990Shell from "../pages/scm-v2/Scm2990Shell";
import { CONTS_EMBEDDED } from "../conts/embed";
import { MobileCrashBoundary } from "./MobileCrashBoundary";

const QuotationsList = lazy(() => import("../pages/renovation/QuotationsList").then((m) => ({ default: m.QuotationsList })));
const SalesOrderNew = lazy(() => import("../pages/scm-v2/SalesOrderNew").then((m) => ({ default: m.SalesOrderNew })));
const QuotationEditor = lazy(() => import("../pages/renovation/QuotationEditor").then((m) => ({ default: m.QuotationEditor })));
const QuotationTemplates = lazy(() => import("../pages/renovation/QuotationTemplates").then((m) => ({ default: m.QuotationTemplates })));
const OldTemplateAddress = lazy(() => import("../pages/renovation/QuotationTemplates").then((m) => ({ default: m.OldTemplateAddress })));
const RenovationPackages = lazy(() => import("../pages/renovation/RenovationPackages").then((m) => ({ default: m.RenovationPackages })));
const RenovationPackageSetup = lazy(() => import("../pages/renovation/RenovationPackageSetup").then((m) => ({ default: m.RenovationPackageSetup })));
const RenovationPackageEditor = lazy(() => import("../pages/renovation/RenovationPackageEditor").then((m) => ({ default: m.RenovationPackageEditor })));
const RenovationSalesOrder = lazy(() => import("../pages/renovation/RenovationSalesOrder").then((m) => ({ default: m.RenovationSalesOrder })));
const VariationOrderEditor = lazy(() => import("../pages/renovation/VariationOrderEditor").then((m) => ({ default: m.VariationOrderEditor })));
const RenovationSettings = lazy(() => import("../pages/renovation/RenovationSettings").then((m) => ({ default: m.RenovationSettings })));

export function MobileRenovationDocs({ onBack }: { onBack: () => void }) {
  return (
    <div className="conts-reno-docs" style={{ position: "fixed", inset: 0, display: "flex", flexDirection: "column", background: "var(--app-bg, #faf8f4)" }}>
      {/* The page header pins itself under the desktop's phone top bar (top-14), which is not drawn here. */}
      <style>{".conts-reno-docs .sticky.top-14 { top: 0; }"}</style>
      {/* Inside Property OS its own menu is the way out; on its own the phone app needs one. */}
      {!CONTS_EMBEDDED && (
        <button type="button" onClick={onBack}
          style={{ flex: "none", textAlign: "left", background: "#fff", border: "none", borderBottom: "1px solid var(--line, #e6e2da)", padding: "calc(env(safe-area-inset-top) + 12px) 16px 12px", fontFamily: "inherit", fontSize: 14, fontWeight: 600 }}>
          {"‹"} Menu
        </button>
      )}
      <div style={{ flex: 1, minHeight: 0, overflowY: "auto", overflowX: "hidden", padding: "0 14px 32px" }}>
        <Scm2990Shell>
          <MobileCrashBoundary resetKey="reno-docs" fallback={<div style={{ padding: 24, textAlign: "center", fontSize: 13, color: "#8a8f86" }}>This screen could not open. Go back to Menu and try again.</div>}>
          <Suspense fallback={<div style={{ padding: 24, textAlign: "center", fontSize: 13, color: "#8a8f86" }}>Loading…</div>}>
            <Routes>
              <Route path="/scm/renovation/quotations" element={<QuotationsList />} />
              <Route path="/scm/renovation/quotations/new" element={<SalesOrderNew asQuotation />} />
              <Route path="/scm/renovation/quotations/:id" element={<QuotationEditor />} />
              <Route path="/scm/renovation/templates" element={<QuotationTemplates />} />
              <Route path="/scm/renovation/templates/:id" element={<OldTemplateAddress />} />
              <Route path="/scm/renovation/packages" element={<RenovationPackages />} />
              <Route path="/scm/renovation/packages/new" element={<RenovationPackageSetup />} />
              <Route path="/scm/renovation/packages/:id" element={<RenovationPackageEditor />} />
              <Route path="/scm/renovation/contracts/:docNo" element={<RenovationSalesOrder />} />
              <Route path="/scm/renovation/variation-orders/:id" element={<VariationOrderEditor />} />
              <Route path="/scm/renovation/settings" element={<RenovationSettings />} />
              <Route path="/scm/renovation/*" element={<Navigate to="/scm/renovation/quotations" replace />} />
              <Route path="*" element={null} />
            </Routes>
          </Suspense>
          </MobileCrashBoundary>
        </Scm2990Shell>
      </div>
    </div>
  );
}
