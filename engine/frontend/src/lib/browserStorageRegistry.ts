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

/**
 * Registry of browser-storage ownership. This deliberately classifies existing
 * layout keys without migrating them; changing a physical key is a separate UX
 * decision because it resets a user's table layout.
 */
export const BROWSER_STORAGE_KEY_REGISTRY: readonly StorageKeyRegistration[] = [
  { id: "auth-token", classification: "AUTH", storage: ["localStorage", "sessionStorage"], keyFamily: "auth:token", matches: exact("auth:token") },
  { id: "auth-pass", classification: "AUTH", storage: ["localStorage", "sessionStorage"], keyFamily: "auth:pass (session pass, mirrors auth:token store)", matches: exact("auth:pass") },
  { id: "auth-local-suppression", classification: "AUTH", storage: ["sessionStorage"], keyFamily: "auth:local-token-suppressed", matches: exact("auth:local-token-suppressed") },
  { id: "active-company", classification: "AUTH", storage: ["localStorage", "sessionStorage"], keyFamily: "houzs.activeCompanyId.v2 (durable, keyed u<user>) + houzs.activeCompanyId.tab (this tab) + pre-v2 ownerless keys, cleanup only", matches: prefix("houzs.activeCompanyId") },
  { id: "remembered-login", classification: "AUTH", storage: ["localStorage"], keyFamily: "houzs:login:lastEmail:v1 (+ legacy aliases)", matches: (key) => ["houzs:login:lastEmail:v1", "auth:lastEmail", "houzs_remember_email"].includes(key) },
  { id: "mail-drafts", classification: "DRAFT_UI", storage: ["localStorage"], keyFamily: "houzs-mail-local:v1|v2:u<user>:c<company>", matches: (key) => key === "houzs-mail-local:v1" || key.startsWith("houzs-mail-local:v2:") },
  // Unsaved renovation form drafts (Quotation editor, VO editor, the desktop
  // quotation inside SalesOrderNew): "Restore your draft?" after a closed tab or
  // a reload. Kept 7 days per browser, then dropped on the next read; cleared on
  // a successful save. Keyed by record + revision (vo:<id>,
  // quotation:<id>:<rev>, quotation-desk:<id>:<rev>); never applied by itself.
  { id: "renovation-form-drafts", classification: "DRAFT_UI", storage: ["localStorage"], keyFamily: "conts:reno-draft:(vo:<id>|quotation:<id>:<rev>|quotation-desk:<id>:<rev>)", matches: prefix("conts:reno-draft:") },
  // Unsaved create/edit form drafts (SO / DO / SI / PI / PV / Production Order new, PO edit, Package editor;
  // lib/formDraft.ts): offered back as "Restore unsaved draft?" after a reload. 7 days, cleared on save or Discard.
  { id: "form-drafts", classification: "DRAFT_UI", storage: ["localStorage"], keyFamily: "conts:form-draft:u<user>:c<company>:<form>:<id|new>", matches: prefix("conts:form-draft:") },
  { id: "payment-retry-handoffs", classification: "DRAFT_UI", storage: ["localStorage"], keyFamily: "houzs:scm-handoff:v<version>:(so|si)PaymentRetry:u<user>:c<company>:<document>", matches: (key) => /^houzs:scm-handoff:v\d+:(?:so|si)PaymentRetry:u\d+:c\d+:.+$/.test(key) },
  { id: "scm-handoffs", classification: "TRANSIENT", storage: ["sessionStorage"], keyFamily: "houzs:scm-handoff:v<version>:<registered non-payment handoff>", matches: (key) => SCM_TRANSIENT_KEYS.has(key) },
  { id: "projects-board-cache", classification: "CACHE", storage: ["localStorage"], keyFamily: "board-cache:v1:<name>:u<user>:c<company>", matches: (key) => /^board-cache:v1:.+:u\d+:c\d+$/.test(key) },
  { id: "query-snapshots", classification: "CACHE", storage: ["localStorage"], keyFamily: "houzs-rq-snapshot:<build>:<session>:<company>", matches: prefix("houzs-rq-snapshot:") },
  { id: "new-version-screen", classification: "TRANSIENT", storage: ["sessionStorage"], keyFamily: "conts-engine-kept-screen (the phone screen open when a new version loaded, ids only, taken once; cleared on sign-out)", matches: exact("conts-engine-kept-screen") },
  { id: "new-version-tried", classification: "DEVICE_PREF", storage: ["sessionStorage"], keyFamily: "conts-engine-version-tried (the version this tab already loaded by itself)", matches: exact("conts-engine-version-tried") },
  { id: "maintenance-line-read", classification: "DEVICE_PREF", storage: ["localStorage"], keyFamily: "conts.maintenance.ok (the maintenance line this browser closed with OK)", matches: exact("conts.maintenance.ok") },
  { id: "maintenance-tester", classification: "DEVICE_PREF", storage: ["sessionStorage"], keyFamily: "conts.maintenance.pass (the maintenance tester code of this tab; it stays through signing in, which a tester does during maintenance)", matches: exact("conts.maintenance.pass") },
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
  // Brought over with Houzs's bank reconciliation (14 Dec 2026): where a page was scrolled, and what it had ticked, when a
  // document was opened from it, given back once on return. Ids and document numbers only, no identity data.
  { id: "return-scroll", classification: "TRANSIENT", storage: ["sessionStorage"], keyFamily: "houzs.returnScroll.v1 (where a page was scrolled when a document was opened from it, per address, taken once on return; last 20, 30 minutes)", matches: exact("houzs.returnScroll.v1") },
  { id: "return-picks", classification: "TRANSIENT", storage: ["sessionStorage"], keyFamily: "houzs.returnPicks.v1 (what a page had ticked when a document was opened from it, per address, taken once on return; last 20, 30 minutes)", matches: exact("houzs.returnPicks.v1") }, // gitleaks:allow — a sessionStorage key's name, not a credential
  // Owner 2026-08-24: "i want make it my filter didnt close until i manually
  // clear filter or close erp then filter will auto clear". Session-scoped for
  // exactly that reason — it survives opening a project and coming back, and
  // dies with the tab — the same shape scm-list-return and assr-list-filter
  // above already use for their detail-Back. It was localStorage (an
  // IDENTITY_PREF), which kept last week's filters alive on the next login.
  // The legacy localStorage copies are cleaned up by useStickyFilters.
  { id: "list-filters", classification: "TRANSIENT", storage: ["localStorage", "sessionStorage"], keyFamily: "filters:<page>:u<user>:c<company> (per-tab list filters; localStorage listed for cleanup of the pre-2026-08-24 copies only)", matches: (key) => /^filters:.+:u\d+:c\d+$/.test(key) },
  { id: "mobile-mode-override", classification: "TRANSIENT", storage: ["localStorage", "sessionStorage"], keyFamily: "hz_force_mobile (session + legacy local cleanup)", matches: exact("hz_force_mobile") },
  { id: "legacy-notification-preference", classification: "TRANSIENT", storage: ["localStorage"], keyFamily: "notifications:browserPush (ownerless cleanup only)", matches: exact("notifications:browserPush") },
  { id: "scan-toast-acks", classification: "TRANSIENT", storage: ["localStorage"], keyFamily: "houzs:scan-draft-acked:u<user>:c<company>", matches: prefix("houzs:scan-draft-acked:") },
  // "I have seen today's pending-work reminder" (owner 2026-09-09). The DATE is
  // part of the key, which is the whole mechanism: tomorrow's key does not
  // exist yet, so the reminder returns by itself with no cron to run and
  // nothing to reset. localStorage, not session — acknowledging it must
  // survive a refresh, or the modal would reappear all day.
  { id: "pending-reminder-acks", classification: "TRANSIENT", storage: ["localStorage"], keyFamily: "pending-reminder:u<user>:c<company>:<YYYY-MM-DD>", matches: (key) => /^pending-reminder:u\d+:c\d+:\d{4}-\d{2}-\d{2}$/.test(key) },
  { id: "identity-preferences", classification: "IDENTITY_PREF", storage: ["localStorage"], keyFamily: "<approved preference base>:u<user>:c<company>", matches: identityPreference },
  { id: "beta-last-project", classification: "DEVICE_PREF", storage: ["localStorage"], keyFamily: "beta:lastProject", matches: exact("beta:lastProject") },
  { id: "renovation-quotations-view", classification: "DEVICE_PREF", storage: ["localStorage"], keyFamily: "renovation-quotations-view", matches: exact("renovation-quotations-view") },
  // Issue PO from a petty cash receipt (#1695): the stock location finance last picked for that float's POs.
  { id: "po-from-receipt-location", classification: "DEVICE_PREF", storage: ["localStorage"], keyFamily: "conts.poFromReceipt.location.<floatId>", matches: prefix("conts.poFromReceipt.location.") },
  // How the Sales orders list opens on this browser (sort, rows per page), read before the page is on screen.
  { id: "so-list-opening", classification: "DEVICE_PREF", storage: ["localStorage"], keyFamily: "conts:so-list-opening", matches: exact("conts:so-list-opening") },
  { id: "project-list-order-columns", classification: "DEVICE_PREF", storage: ["localStorage"], keyFamily: "conts:project-list-order-columns", matches: exact("conts:project-list-order-columns") },
  { id: "posting-rules-agreed", classification: "DEVICE_PREF", storage: ["localStorage"], keyFamily: "conts.postingRules.<user> (agreed to the chat rules on this device; no record data)", matches: prefix("conts.postingRules.") },
  { id: "pwa-dismissals", classification: "DEVICE_PREF", storage: ["localStorage"], keyFamily: "pwa:<surface>:dismissed-at", matches: prefix("pwa:") },
  // Native-app opt-ins, per DEVICE and per install. Currently just the
  // biometric-session flag (native:biometric-session) that gates unlocking a
  // Keychain-held session with Face ID. NOT identity data: it stores whether the
  // feature is on for this handset, never who is signed in — the session itself
  // lives in the iOS Keychain, not here.
  { id: "native-app-opt-ins", classification: "DEVICE_PREF", storage: ["localStorage"], keyFamily: "native:<feature>", matches: prefix("native:") },
  { id: "mobile-language", classification: "DEVICE_PREF", storage: ["localStorage"], keyFamily: "houzs.mobile.lang", matches: exact("houzs.mobile.lang") },
  // Floating Assistant panel size — a per-device layout preference (width/height
  // of the draggable chat card), no identity/company data, same class as the
  // ResizableDrawer panel widths.
  { id: "assistant-panel-size", classification: "DEVICE_PREF", storage: ["localStorage"], keyFamily: "houzs:assistant-panel-w | houzs:assistant-panel-h", matches: (key) => key === "houzs:assistant-panel-w" || key === "houzs:assistant-panel-h" },
  { id: "data-table-layout", classification: "DEVICE_PREF", storage: ["localStorage"], keyFamily: "dt:<part>:<table family>", matches: prefix("dt:") },
  // Option B delivery side map (2026-08-08): whether the map panel is open or
  // collapsed on each arrangement page — a per-device layout preference, same
  // class as the panel- widths. No identity/company data (the value is '0'/'1').
  { id: "delivery-map-open", classification: "DEVICE_PREF", storage: ["localStorage"], keyFamily: "dmap-open.<page>.v1", matches: prefix("dmap-open.") },
  // Option B compact-columns DEFAULT (2026-08-08 amendment): whether the board
  // auto-narrows to the essential columns while the side map is open — a
  // per-device layout preference the user can toggle off (and any explicit
  // Columns-panel choice switches it off). Same class as dmap-open; '0'/'1'.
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

/** Files allowed to access browser storage directly. New callers require an
 * explicit ownership review; consumers should otherwise use existing helpers. */
export const PRODUCTION_STORAGE_CALLERS = [
  "components/AndroidInstallGuide.tsx",
  "components/announcementLocalAcks.ts",
  "components/AssistantLauncher.tsx",
  // Floating Assistant panel: persists ONLY its own width/height (DEVICE_PREF,
  // assistant-panel-size family) — a layout preference, no identity/company data.
  "components/AssistantPanel.tsx",
  "components/assistantLauncherPosition.ts",
  "components/DataTable.tsx",
  "components/IosInstallGuide.tsx",
  "components/PwaBanners.tsx",
  "components/pwaDismissal.ts",
  // Generic resizable slide-over: persists ONLY its chosen width (a DEVICE_PREF
  // under the panel- family) per caller-supplied storageKey. No identity/company
  // data — the key is a layout preference, same class as the DataGrid layouts.
  "components/ResizableDrawer.tsx",
  // Shared CHROME for the SCM record detail drawers (SO/PO/GRN/PI/DO/DR/PR/SI):
  // persists ONLY the one shared drawer width under panel-scm-detail-drawer.v1,
  // same DEVICE_PREF layout class as ResizableDrawer above.
  "components/ResizableDetailDrawer.tsx",
  // Option B delivery side map: persists ONLY its open/collapsed flag and the
  // compact-columns default per page (dmap-open.<page>.v1 /
  // dmap-compact.<page>.v1, both DEVICE_PREF) — layout preferences, no
  // identity or company data, same class as the ResizableDrawer widths.
  "components/scm/DeliveryMapPanel.tsx",
  "components/RouteFallback.tsx",
  // The banner's local-ack memo moved into the shared hook (desktop + mobile
  // pop-ups answer "have I seen this?" the same way); AnnouncementBanner.tsx is
  // presentation only and no longer touches storage.
  "components/useAnnouncementBanner.ts",
  // conts:so-list-opening (DEVICE_PREF): how the Sales orders list opens, nothing about a person or a record.
  "conts/openingRequests.ts",
  // conts.maintenance.ok and conts.maintenance.pass (DEVICE_PREF): the maintenance notices, nothing about a person or a record.
  "conts/system-upgrade/view.ts",
  // conts:project-list-order-columns (DEVICE_PREF): whether the project list shows an order column.
  "pages/renovation-beta/projectListQueries.ts",
  "hooks/useIdentityPreference.ts",
  "hooks/useListMemory.ts",
  "hooks/useLocalStorage.ts",
  "hooks/usePendingReminder.ts",
  "hooks/useStickyFilters.ts",
  "lib/activeCompany.ts",
  "lib/authToken.ts",
  "lib/browserNotificationPreference.ts",
  // chunk-action-reload + chunk-print-resume (sessionStorage, TRANSIENT): the
  // cooldown and the print to reopen after a stale-build reload.
  "lib/chunkActionRecovery.ts",
  // conts-engine-version-tried + conts-engine-kept-screen (sessionStorage): the reload guard and the phone's place.
  "lib/newVersion.ts",
  // conts.transientOwner.v1 (sessionStorage, TRANSIENT): whose this tab's TRANSIENT keys are; removes them, and only
  // them, when another person signs in.
  "lib/transientOwner.ts",
  // Native app: reads/writes ONLY the per-device biometric opt-in flag
  // (native:biometric-session, DEVICE_PREF). The session it unlocks lives in the
  // iOS Keychain, never in browser storage — this file touches localStorage for
  // the on/off switch and nothing else.
  "lib/nativeSession.ts",
  // native:push-token — the APNs device token last registered from this phone,
  // remembered ONLY so logout can delete the server row. Same native:<feature>
  // family; not a secret (an APNs token is useless without our provider key).
  "lib/nativePush.ts",
  "lib/backTrail.ts",
  "lib/query-persist.ts",
  "lib/rememberedEmail.ts",
  // Unsaved renovation form drafts (renovation-form-drafts, DRAFT_UI): the
  // Quotation / VO editors and the desktop quotation in SalesOrderNew offer
  // "Restore your draft?". Kept 7 days per browser; only conts:reno-draft:*
  // keys; read, write and remove, never a whole-store clear. Reviewed with
  // the Hookka form-draft port (2026-11-11).
  "lib/renovation/renovationFormDraft.ts",
  // conts.postingRules.<user> (DEVICE_PREF): "I agree" to the chat rules, per person on this device.
  "lib/postingRules.ts",
  "lib/returnScroll.ts",
  "lib/assrListFilter.ts",
  "lib/scmHandoffStorage.ts",
  "lib/scmListReturn.ts",
  // One-shot cleanup of the dt:sort:* keys a bug made permanent (2026-08-05).
  // Only REMOVES those, plus its own marker so it never runs twice; it writes no
  // preference of its own and reads nothing else.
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
  // Composer draft autosave (2026-09-05): "announcements:draft:u<user>",
  // written debounced while a notice is being written, cleared on post. A
  // half-written notice surviving a closed modal / reload is the point; the
  // key is per user so a shared browser never shows one person's draft to the
  // next. Reviewed with the announcements redesign.
  "pages/announcements/ComposerModal.tsx",
  "pages/renovation/QuotationsList.tsx",
  // Projects list last answer (11 Nov 2026, addf83fa): board-cache:v1:<name>:u<user>:c<company>,
  // a CACHE of the server's board rows so the list shows at once; keyed by
  // user and company through storageIdentity, replaced by the server's answer.
  "pages/renovation-beta/boardCache.ts",
  "pages/renovation-beta/renovationBetaBoardApi.ts",
  "pages/renovation-beta/renovationPoColumns.ts",
  "pages/scm/ProductModels.tsx",
  "pages/scm/SoFromProducts.tsx",
  "pages/scm/SupplierDetail.tsx",
  "pages/scm/receiptPoAutofill.ts",
  "vendor/scm/components/dataGridLayoutStorage.ts",
] as const;
