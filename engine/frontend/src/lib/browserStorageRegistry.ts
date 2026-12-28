import { SCM_HANDOFF_KEYS, SCM_HANDOFF_VERSION } from "./scmHandoffStorage";

export type BrowserStorageClassification =
  | "AUTH"
  | "IDENTITY_PREF"
  | "DEVICE_PREF"
  | "CACHE"
  | "TRANSIENT"
  | "DRAFT_UI";

export type BrowserStorageKind = "localStorage" | "sessionStorage";

type StorageKeyRegistration = {
  id: string;
  classification: BrowserStorageClassification;
  storage: readonly BrowserStorageKind[];
  keyFamily: string;
  matches: (key: string) => boolean;
};

const exact = (candidate: string) => (key: string) => key === candidate;
const prefix = (candidate: string) => (key: string) => key.startsWith(candidate);
const IDENTITY_PREFERENCE_BASES = [
  "announcements:",
  "assr:",
  "houzs-mail-prefs:",
  "houzs:assistant-launcher-pos",
  "notifications:",
  "pp:",
  "projects:",
  "sidebar:",
  "team:",
] as const;

const identityPreference = (key: string): boolean => {
  const match = /^(.*):u\d+:c\d+$/.exec(key);
  return !!match && IDENTITY_PREFERENCE_BASES.some((base) => match[1].startsWith(base));
};
const SCM_TRANSIENT_KEYS = new Set(
  SCM_HANDOFF_KEYS
    .filter((key) => !key.endsWith("PaymentRetry"))
    .map((key) => `houzs:scm-handoff:v${SCM_HANDOFF_VERSION}:${key}`),
);

export const BROWSER_STORAGE_KEY_REGISTRY: readonly StorageKeyRegistration[] = [
  { id: "auth-token", classification: "AUTH", storage: ["localStorage", "sessionStorage"], keyFamily: "auth:token", matches: exact("auth:token") },
  { id: "auth-pass", classification: "AUTH", storage: ["localStorage", "sessionStorage"], keyFamily: "auth:pass (session pass, mirrors auth:token store)", matches: exact("auth:pass") },
  { id: "auth-local-suppression", classification: "AUTH", storage: ["sessionStorage"], keyFamily: "auth:local-token-suppressed", matches: exact("auth:local-token-suppressed") },
  { id: "active-company", classification: "AUTH", storage: ["localStorage", "sessionStorage"], keyFamily: "houzs.activeCompanyId.v2 (durable, keyed u<user>) + houzs.activeCompanyId.tab (this tab) + pre-v2 ownerless keys, cleanup only", matches: prefix("houzs.activeCompanyId") },
  { id: "remembered-login", classification: "AUTH", storage: ["localStorage"], keyFamily: "houzs:login:lastEmail:v1 (+ legacy aliases)", matches: (key) => ["houzs:login:lastEmail:v1", "auth:lastEmail", "houzs_remember_email"].includes(key) },
  { id: "mail-drafts", classification: "DRAFT_UI", storage: ["localStorage"], keyFamily: "houzs-mail-local:v1|v2:u<user>:c<company>", matches: (key) => key === "houzs-mail-local:v1" || key.startsWith("houzs-mail-local:v2:") },
  { id: "renovation-form-drafts", classification: "DRAFT_UI", storage: ["localStorage"], keyFamily: "conts:reno-draft:(vo:<id>|quotation:<id>:<rev>|quotation-desk:<id>:<rev>)", matches: prefix("conts:reno-draft:") },
  { id: "form-drafts", classification: "DRAFT_UI", storage: ["localStorage"], keyFamily: "conts:form-draft:u<user>:c<company>:<form>:<id|new>", matches: prefix("conts:form-draft:") },
  { id: "payment-retry-handoffs", classification: "DRAFT_UI", storage: ["localStorage"], keyFamily: "houzs:scm-handoff:v<version>:(so|si)PaymentRetry:u<user>:c<company>:<document>", matches: (key) => /^houzs:scm-handoff:v\d+:(?:so|si)PaymentRetry:u\d+:c\d+:.+$/.test(key) },
  { id: "scm-handoffs", classification: "TRANSIENT", storage: ["sessionStorage"], keyFamily: "houzs:scm-handoff:v<version>:<registered non-payment handoff>", matches: (key) => SCM_TRANSIENT_KEYS.has(key) },
  { id: "projects-board-cache", classification: "CACHE", storage: ["localStorage"], keyFamily: "board-cache:v1:<name>:u<user>:c<company>", matches: (key) => /^board-cache:v1:.+:u\d+:c\d+$/.test(key) },
  { id: "query-snapshots", classification: "CACHE", storage: ["localStorage"], keyFamily: "houzs-rq-snapshot:<build>:<session>:<company>", matches: prefix("houzs-rq-snapshot:") },
  { id: "chunk-recovery", classification: "TRANSIENT", storage: ["sessionStorage"], keyFamily: "chunk-recovered-at", matches: exact("chunk-recovered-at") },
  { id: "chunk-action-reload", classification: "TRANSIENT", storage: ["sessionStorage"], keyFamily: "chunk-action-reload (cooldown for the print-action stale-chunk reload)", matches: exact("chunk-action-reload") },
  { id: "chunk-print-resume", classification: "TRANSIENT", storage: ["sessionStorage"], keyFamily: "chunk-print-resume (the print to reopen after that reload)", matches: exact("chunk-print-resume") },
  { id: "workspace-tabs", classification: "TRANSIENT", storage: ["sessionStorage"], keyFamily: "houzs.workspaceTabs.v1 (per-window strip; blob records its {user,company} owner)", matches: exact("houzs.workspaceTabs.v1") },
  { id: "scm-list-return", classification: "TRANSIENT", storage: ["sessionStorage"], keyFamily: "houzs.scmListReturn.v1 (per-section last filtered list URL, for detail Back)", matches: exact("houzs.scmListReturn.v1") },
  { id: "back-trail", classification: "TRANSIENT", storage: ["sessionStorage"], keyFamily: "conts.backTrail.v1 (the pages this tab opened, in order, for Back to the page a record was opened from)", matches: exact("conts.backTrail.v1") },
  { id: "list-memory", classification: "TRANSIENT", storage: ["sessionStorage"], keyFamily: "conts.listMemory.v1 (each list's search, filters and tab, kept when a record is opened and closed; hooks/useListMemory)", matches: exact("conts.listMemory.v1") },
  { id: "transient-owner", classification: "TRANSIENT", storage: ["sessionStorage"], keyFamily: "conts.transientOwner.v1 (the user id this tab's TRANSIENT keys belong to; another person signing in clears them; lib/transientOwner)", matches: exact("conts.transientOwner.v1") },
  { id: "renovation-quotations-list-view", classification: "TRANSIENT", storage: ["sessionStorage"], keyFamily: "renovation-quotations.list-view (the Quotations list search and status pill, kept when a quotation is opened and closed)", matches: exact("renovation-quotations.list-view") },
  { id: "scm-list-focus", classification: "TRANSIENT", storage: ["sessionStorage"], keyFamily: "conts.scmListFocus.v1 (per-section row last opened from a list, scrolled back to on return)", matches: exact("conts.scmListFocus.v1") },
  { id: "assr-list-filter", classification: "TRANSIENT", storage: ["sessionStorage"], keyFamily: "houzs.assrListFilter.v1 (per-tab Service Cases search + stage, for detail Back)", matches: exact("houzs.assrListFilter.v1") },
  { id: "return-scroll", classification: "TRANSIENT", storage: ["sessionStorage"], keyFamily: "houzs.returnScroll.v1 (where a page was scrolled when a document was opened from it, per address, taken once on return; last 20, 30 minutes)", matches: exact("houzs.returnScroll.v1") },
  { id: "return-picks", classification: "TRANSIENT", storage: ["sessionStorage"], keyFamily: "houzs.returnPicks.v1 (what a page had ticked when a document was opened from it, per address, taken once on return; last 20, 30 minutes)", matches: exact("houzs.returnPicks.v1") },
  { id: "list-filters", classification: "TRANSIENT", storage: ["localStorage", "sessionStorage"], keyFamily: "filters:<page>:u<user>:c<company> (per-tab list filters; localStorage listed for cleanup of the pre-2026-08-24 copies only)", matches: (key) => /^filters:.+:u\d+:c\d+$/.test(key) },
  { id: "mobile-mode-override", classification: "TRANSIENT", storage: ["localStorage", "sessionStorage"], keyFamily: "hz_force_mobile (session + legacy local cleanup)", matches: exact("hz_force_mobile") },
  { id: "legacy-notification-preference", classification: "TRANSIENT", storage: ["localStorage"], keyFamily: "notifications:browserPush (ownerless cleanup only)", matches: exact("notifications:browserPush") },
  { id: "scan-toast-acks", classification: "TRANSIENT", storage: ["localStorage"], keyFamily: "houzs:scan-draft-acked:u<user>:c<company>", matches: prefix("houzs:scan-draft-acked:") },
  { id: "pending-reminder-acks", classification: "TRANSIENT", storage: ["localStorage"], keyFamily: "pending-reminder:u<user>:c<company>:<YYYY-MM-DD>", matches: (key) => /^pending-reminder:u\d+:c\d+:\d{4}-\d{2}-\d{2}$/.test(key) },
  { id: "identity-preferences", classification: "IDENTITY_PREF", storage: ["localStorage"], keyFamily: "<approved preference base>:u<user>:c<company>", matches: identityPreference },
  { id: "beta-last-project", classification: "DEVICE_PREF", storage: ["localStorage"], keyFamily: "beta:lastProject", matches: exact("beta:lastProject") },
  { id: "renovation-quotations-view", classification: "DEVICE_PREF", storage: ["localStorage"], keyFamily: "renovation-quotations-view", matches: exact("renovation-quotations-view") },
  { id: "po-from-receipt-location", classification: "DEVICE_PREF", storage: ["localStorage"], keyFamily: "conts.poFromReceipt.location.<floatId>", matches: prefix("conts.poFromReceipt.location.") },
  { id: "pwa-dismissals", classification: "DEVICE_PREF", storage: ["localStorage"], keyFamily: "pwa:<surface>:dismissed-at", matches: prefix("pwa:") },
  { id: "native-app-opt-ins", classification: "DEVICE_PREF", storage: ["localStorage"], keyFamily: "native:<feature>", matches: prefix("native:") },
  { id: "mobile-language", classification: "DEVICE_PREF", storage: ["localStorage"], keyFamily: "houzs.mobile.lang", matches: exact("houzs.mobile.lang") },
  { id: "assistant-panel-size", classification: "DEVICE_PREF", storage: ["localStorage"], keyFamily: "houzs:assistant-panel-w | houzs:assistant-panel-h", matches: (key) => key === "houzs:assistant-panel-w" || key === "houzs:assistant-panel-h" },
  { id: "data-table-layout", classification: "DEVICE_PREF", storage: ["localStorage"], keyFamily: "dt:<part>:<table family>", matches: prefix("dt:") },
  { id: "delivery-map-open", classification: "DEVICE_PREF", storage: ["localStorage"], keyFamily: "dmap-open.<page>.v1", matches: prefix("dmap-open.") },
  { id: "delivery-map-compact-columns", classification: "DEVICE_PREF", storage: ["localStorage"], keyFamily: "dmap-compact.<page>.v1", matches: prefix("dmap-compact.") },
  {
    id: "grid-and-panel-layout",
    classification: "DEVICE_PREF",
    storage: ["localStorage"],
    keyFamily: "approved DataGrid/layout families",
    matches: (key) =>
      key.startsWith("dg-") ||
      key.startsWith("panel-") ||
      /^(?:so|cn|crn|delivery-planning|pc-order|pc-receive|pc-return)-drilldown-grid\.v1$/.test(key) ||
      /^(?:do|dr|si)-detail-listing-grid$/.test(key) ||
      key === "so-detail-listing-grid.v2.houzs" ||
      /^(?:so-amendment-list|pr-g\.[a-z0-9-]+|grn-from-po|pv-list|pc-(?:order|receive|return)-list|po-from-so|cn-g\.cn-from-order-lines|cr-g\.cr-from-note-lines|pcr-g\.pcr-from-order-lines|pcrn-g\.pcrn-from-receive-lines)\.layout\.v1$/.test(key),
  },
] as const;

export function classifyBrowserStorageKey(
  key: string,
  storage?: BrowserStorageKind,
): StorageKeyRegistration | undefined {
  return BROWSER_STORAGE_KEY_REGISTRY.find(
    (entry) => (!storage || entry.storage.includes(storage)) && entry.matches(key),
  );
}

export const PRODUCTION_STORAGE_CALLERS = [
  "components/AndroidInstallGuide.tsx",
  "components/announcementLocalAcks.ts",
  "components/AssistantLauncher.tsx",
  "components/AssistantPanel.tsx",
  "components/assistantLauncherPosition.ts",
  "components/DataTable.tsx",
  "components/IosInstallGuide.tsx",
  "components/PwaBanners.tsx",
  "components/pwaDismissal.ts",
  "components/ResizableDrawer.tsx",
  "components/ResizableDetailDrawer.tsx",
  "components/scm-v2/DeliveryMapPanel.tsx",
  "components/RouteFallback.tsx",
  "components/useAnnouncementBanner.ts",
  "hooks/useIdentityPreference.ts",
  "hooks/useListMemory.ts",
  "hooks/useLocalStorage.ts",
  "hooks/usePendingReminder.ts",
  "hooks/useStickyFilters.ts",
  "lib/activeCompany.ts",
  "lib/authToken.ts",
  "lib/browserNotificationPreference.ts",
  "lib/chunkActionRecovery.ts",
  // conts.transientOwner.v1 (sessionStorage, TRANSIENT): whose this tab's TRANSIENT keys are; removes them, and only
  // them, when another person signs in.
  "lib/transientOwner.ts",
  // Native app: reads/writes ONLY the per-device biometric opt-in flag
  // (native:biometric-session, DEVICE_PREF). The session it unlocks lives in the
  // iOS Keychain, never in browser storage — this file touches localStorage for
  // the on/off switch and nothing else.
  "lib/nativeSession.ts",
  "lib/nativePush.ts",
  "lib/backTrail.ts",
  "lib/query-persist.ts",
  "lib/rememberedEmail.ts",
  "lib/renovation/renovationFormDraft.ts",
  "lib/returnScroll.ts",
  "lib/assrListFilter.ts",
  "lib/scmHandoffStorage.ts",
  "lib/scmListReturn.ts",
  "lib/staleSortReset.ts",
  // Server-stored column layouts. Writes the SAME dt:* device-pref keys
  // DataTable owns (plus a dt:sync:* marker in that family) so a table renders
  // the account's saved layout on the first paint. Column keys only — no
  // identity data, and the company comes from the request, never from storage.
  "lib/tableLayouts.ts",
  "lib/workspaceTabs.ts",
  "mobile/mobileI18n.ts",
  "mobile/MobileSalesOrders.tsx",
  "mobile/useIsMobile.ts",
  "pages/MailCenter/mail-local.ts",
  "pages/MailCenter/mail-prefs.ts",
  "pages/announcements/ComposerModal.tsx",
  "pages/renovation/QuotationsList.tsx",
  "pages/renovation-beta/boardCache.ts",
  "pages/renovation-beta/renovationBetaBoardApi.ts",
  "pages/renovation-beta/renovationPoColumns.ts",
  "pages/scm-v2/ProductModels.tsx",
  "pages/scm-v2/SoFromProducts.tsx",
  "pages/scm-v2/SupplierDetail.tsx",
  "pages/scm-v2/receiptPoAutofill.ts",
  "vendor/scm/components/dataGridLayoutStorage.ts",
] as const;
