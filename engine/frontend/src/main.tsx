import React, { lazy } from "react";
import ReactDOM from "react-dom/client";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import App from "./App";
import "./index.css";
import "./vendor/design-system/tokens.css";
import { ToastProvider } from "./hooks/useToast";
import { DialogProvider } from "./hooks/useDialog";
import { AuthProvider } from "./auth/AuthContext";
import { AuthGate } from "./auth/AuthGate";
import { PwaBanners } from "./components/PwaBanners";
import { NewVersionBanner } from "./components/NewVersionBanner";
import { ChunkReloadBoundary } from "./components/RouteFallback";
import { LazySlot } from "./components/LazySlot";
import { registerPwa } from "./pwa";
import { installGlobalErrorReporting } from "./lib/errorReporter";
import { installChunkFailureWatch } from "./lib/staleBuild";
import { clearStaleTableSorts } from "./lib/staleSortReset";
import { consumeCompanyUrlSeed } from "./lib/activeCompany";
import { QueryClientProvider } from "@tanstack/react-query";
import { queryClient } from "./lib/queryClient";
import { tokenStore } from "./api/client";
import { restoreNativeSession } from "./lib/nativeSession";
import { registerNativePush } from "./lib/nativePush";
import { readAuthToken } from "./lib/authToken";
import { canonicalRedirectUrl } from "./lib/canonicalHost";
import { useAppSurface } from "./routing/appSurface";
import { consumeContsSignIn, listenForContsNavigation } from "./conts/embed";

consumeContsSignIn();
listenForContsNavigation();

const canonicalTarget = canonicalRedirectUrl(window.location.href);
if (canonicalTarget) window.location.replace(canonicalTarget);

const SurveyPublic = lazy(() => import("./pages/SurveyPublic").then((m) => ({ default: m.SurveyPublic })));
const PortalApp = lazy(() => import("./portal/PortalApp").then((m) => ({ default: m.PortalApp })));
const PublicDoScan = lazy(() => import("./pages/PublicDoScan").then((m) => ({ default: m.PublicDoScan })));
const PublicDoScanBasket = lazy(() => import("./pages/PublicDoScanBasket").then((m) => ({ default: m.PublicDoScanBasketPage })));
const ResetPassword = lazy(() => import("./pages/ResetPassword").then((m) => ({ default: m.ResetPassword })));
const AcceptInviteScreen = lazy(() => import("./auth/AuthScreens").then((m) => ({ default: m.AcceptInviteScreen })));
const PrivacyPolicy = lazy(() => import("./pages/PrivacyPolicy").then((m) => ({ default: m.PrivacyPolicy })));
const ContractorCalendar = lazy(() => import("./pages/ContractorCalendar").then((m) => ({ default: m.ContractorCalendar })));
const BetaClientLinkPage = lazy(() => import("./pages/renovation-beta/BetaClientLinkPage").then((m) => ({ default: m.BetaClientLinkPage })));
const BrandCalendar = lazy(() => import("./pages/ContractorCalendar").then((m) => ({ default: m.BrandCalendar })));

function PublicFallback() {
  return <div className="flex min-h-screen items-center justify-center text-sm text-ink-muted">Loading</div>;
}

if (!canonicalTarget) registerPwa();

installGlobalErrorReporting();
installChunkFailureWatch();
clearStaleTableSorts();

consumeCompanyUrlSeed();

// View-as hand-off (owner 2026-07-17): the owner's local "Portal Viewer"
// launcher opens this app with #login-as=<token> so they can hop between
// accounts in one click while reviewing the portal. On staging the launcher
// logs into shared-password test accounts; on production it uses the
// owner-only POST /users/:id/impersonate (1-hour tokens, audited). Consume
// the token BEFORE React boots, store it session-only (never "remember me"),
// and scrub it from the URL/history. NOTE this hook mints nothing — it only
// stores a token the API already issued to an authorised caller.
const LOGIN_AS_HOSTS = new Set([
  "houzs-erp-staging.pages.dev",
  "houzs-erp.pages.dev",
  "erp.houzscentury.com",
]);
if (LOGIN_AS_HOSTS.has(window.location.hostname)) {
  const m = /[#&]login-as=([^&]+)/.exec(window.location.hash);
  if (m) {
    // Through tokenStore, not a hand-rolled pair of storage calls: it owns the
    // persistent/session split, and open-coding it here is what let this path
    // drift. persistent=false keeps the "never remember me" intent.
    tokenStore.set(decodeURIComponent(m[1]), false);
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
  }

  // POS→Houzs SSO handoff (2026-07-22): a POS button opens
  //   https://erp.houzscentury.com/#sso=<token>&next=<path>
  // where <token> came from POST /api/pos/exchange-web-session (mints a fresh
  // desktop session for the same user). Store the token session-only, jump to
  // <next>, and scrub the hash — so the salesperson lands on the Houzs page
  // (Manual SO / Service Case) already logged in, no email+password prompt.
  // Same tokenStore + `persistent: false` semantics as the login-as flow above.
  const sso = /[#&]sso=([^&]+)/.exec(window.location.hash);
  if (sso) {
    tokenStore.set(decodeURIComponent(sso[1]), false);
    const next = /[#&]next=([^&]+)/.exec(window.location.hash);
    const rawNext = next ? decodeURIComponent(next[1]) : "/";
    const safeNext = /^\/(?!\/)/.test(rawNext) ? rawNext : "/";
    window.history.replaceState(null, "", safeNext);
  }
}

function RootApp() {
  const surface = useAppSurface();
  if (surface === "survey") {
    return (
      <LazySlot resetKey={`public:${surface}`} fallback={<PublicFallback />}>
        <SurveyPublic />
      </LazySlot>
    );
  }
  if (surface === "portal") {
    return (
      <LazySlot resetKey={`public:${surface}`} fallback={<PublicFallback />}>
        <PortalApp />
      </LazySlot>
    );
  }
  if (surface === "doscan") {
    return (
      <LazySlot resetKey={`public:${surface}`} fallback={<PublicFallback />}>
        <PublicDoScan />
      </LazySlot>
    );
  }
  if (surface === "doscanbasket") {
    return (
      <LazySlot resetKey={`public:${surface}`} fallback={<PublicFallback />}>
        <PublicDoScanBasket />
      </LazySlot>
    );
  }
  if (surface === "contractor") {
    return (
      <LazySlot resetKey={`public:${surface}`} fallback={<PublicFallback />}>
        <ContractorCalendar />
      </LazySlot>
    );
  }
  if (surface === "brand") {
    return (
      <LazySlot resetKey={`public:${surface}`} fallback={<PublicFallback />}>
        <BrandCalendar />
      </LazySlot>
    );
  }
  if (surface === "clientpo") {
    return (
      <LazySlot resetKey={`public:${surface}`} fallback={<PublicFallback />}>
        <BetaClientLinkPage />
      </LazySlot>
    );
  }
  if (surface === "reset") {
    return (
      <LazySlot resetKey={`public:${surface}`} fallback={<PublicFallback />}>
        <Routes>
          <Route path="/reset/:token" element={<ResetPassword />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </LazySlot>
    );
  }
  if (surface === "invite") {
    return (
      <AuthProvider>
        <LazySlot resetKey={`public:${surface}`} fallback={<PublicFallback />}>
          <Routes>
            <Route path="/invite/:token" element={<AcceptInviteScreen />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </LazySlot>
      </AuthProvider>
    );
  }
  if (surface === "privacy") {
    return (
      <LazySlot resetKey={`public:${surface}`} fallback={<PublicFallback />}>
        <Routes>
          <Route path="/privacy" element={<PrivacyPolicy />} />
          <Route path="*" element={<Navigate to="/privacy" replace />} />
        </Routes>
      </LazySlot>
    );
  }
  return (
    <AuthProvider>
      <AuthGate>
        <App />
      </AuthGate>
      <NewVersionBanner />
    </AuthProvider>
  );
}

await restoreNativeSession();

if (readAuthToken()) void registerNativePush();

window.addEventListener("load", () => {
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = "/fonts/fonts-cjk-v1.css";
  document.head.appendChild(link);
});

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <ChunkReloadBoundary>
    <QueryClientProvider client={queryClient}>
    <BrowserRouter>
      <ToastProvider>
       <DialogProvider>
        <RootApp />
        <PwaBanners />
       </DialogProvider>
      </ToastProvider>
    </BrowserRouter>
    </QueryClientProvider>
    </ChunkReloadBoundary>
  </React.StrictMode>
);
