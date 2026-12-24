import { CONTS_EMBEDDED } from "../conts/embed";
import { takeBack } from "../lib/backTrail";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, ShieldAlert } from "lucide-react";
import { Sidebar } from "./Sidebar";
import { GlobalSearchTrigger } from "./GlobalSearch";
import { TopNavbar } from "./TopNavbar";
import { RefreshButton } from "./RefreshButton";
import { MobileTabBar } from "./MobileTabBar";
import { PullToRefresh, PullToRefreshGuardProvider } from "./PullToRefresh";
import { RowActionsMenu, type MenuItem } from "./RowActionsMenu";
import { useBranding } from "../hooks/useBranding";
import { CompanyMark } from "./CompanyMark";
import { usePageHeaderOffset } from "./usePageHeaderOffset";

interface Props {
  children: ReactNode;
}

export function Layout({ children }: Props) {
  const [collapsed, setCollapsed] = useState(false);

  useBranding();

  useEffect(() => {
    void import("../lib/prefetch-routes")
      .then((m) => m.prefetchTopRoutes())
      .catch(() => {});
  }, []);

  const writesDisabled = false;

  return (
    <div className="flex h-dvh min-h-dvh w-screen overflow-hidden">
      {!CONTS_EMBEDDED && (
        <Sidebar
          collapsed={collapsed}
          onToggle={() => setCollapsed((c) => !c)}
          mobileOpen={false}
        />
      )}

      <main className="paper-grain thin-scroll flex-1 min-w-0 overflow-y-auto overflow-x-hidden">
        {!CONTS_EMBEDDED && <MobileTopBar />}

        {!CONTS_EMBEDDED && <TopNavbar />}

        {writesDisabled && <ReadOnlyBanner />}

        <PullToRefreshGuardProvider>
          <PullToRefresh className="w-full px-3 pt-6 pb-[calc(10rem+env(safe-area-inset-bottom))] sm:px-4 sm:pt-8 lg:px-4 lg:pt-2 lg:pb-10 animate-rise">
            {children}
          </PullToRefresh>
        </PullToRefreshGuardProvider>
      </main>

      {!CONTS_EMBEDDED && <MobileTabBar />}
    </div>
  );
}

function MobileTopBar() {
  return (
    <div className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-border bg-surface/95 px-4 backdrop-blur-sm lg:hidden">
      <CompanyMark
        variant="wordmark"
        imgClassName="h-5 w-auto max-w-[104px] object-contain sm:h-7 sm:max-w-[140px]"
        textClassName="truncate text-[13px] font-bold tracking-tight text-ink sm:text-[15px]"
      />
      <div className="ml-auto flex min-w-0 items-center gap-1.5">
        <GlobalSearchTrigger collapsed />
        <RefreshButton />
      </div>
    </div>
  );
}

function ReadOnlyBanner() {
  return (
    <div className="sticky top-14 z-10 border-b border-warning-text/30 bg-warning-bg/95 backdrop-blur-sm lg:top-0">
      <div className="flex w-full items-start gap-3 px-3 py-2.5 sm:px-4 lg:px-4">
        <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-warning-text/15 text-warning-text">
          <ShieldAlert size={13} strokeWidth={2.4} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-[10px] font-semibold uppercase tracking-brand text-warning-text">
            Read-Only Mode
          </div>
          <div className="text-[12px] font-medium leading-snug text-warning-text/90">
            Outside sync is paused. Edits are saved here but{" "}
            <span className="font-semibold">not sent out</span>.
          </div>
        </div>
      </div>
    </div>
  );
}

interface PageHeaderProps {
  title: string;
  description?: string;
  actions?: ReactNode;
  primaryAction?: ReactNode;
  secondaryActions?: MenuItem[];
  eyebrow?: string;
  eyebrowMeta?: ReactNode;
  dense?: boolean;
  titleSize?: "default" | "sm";
  back?: boolean | string;
  beforeBack?: () => boolean | Promise<boolean>;
}

export function PageHeader({
  title,
  description,
  actions,
  primaryAction,
  secondaryActions,
  eyebrow,
  eyebrowMeta,
  dense,
  titleSize = "default",
  back,
  beforeBack,
}: PageHeaderProps) {
  const secondary = secondaryActions ?? [];
  const hasSecondary = secondary.length > 0;
  const hasSingleSecondary = secondary.length === 1;
  const hasActions = !!actions || !!primaryAction || hasSecondary;

  const navigate = useNavigate();
  const showBack = back === true || typeof back === "string";
  async function goBack() {
    if (beforeBack && !(await beforeBack())) return;
    const from = takeBack(`${window.location.pathname}${window.location.search}`);
    if (from) navigate(from);
    else if (typeof back === "string") navigate(back);
    else if (window.history.length > 1) navigate(-1);
    else navigate("/");
  }

  const hostRef = usePageHeaderOffset();

  return (
    <div
      className={
        (dense
          ? "page-head sticky top-14 lg:top-[52px] z-10 lg:z-20 -mx-3 sm:-mx-4 lg:-mx-4 px-3 sm:px-4 lg:px-4 bg-bg mb-3 flex flex-col gap-2 border-b border-border pt-3 pb-2 sm:mb-4 sm:pt-4 sm:pb-3 md:flex-row md:flex-wrap md:items-end md:justify-between"
          : "page-head sticky top-14 lg:top-[52px] z-10 lg:z-20 -mx-3 sm:-mx-4 lg:-mx-4 px-3 sm:px-4 lg:px-4 bg-bg mb-4 flex flex-col gap-3 border-b border-border pt-3 pb-3 sm:mb-8 sm:pt-4 sm:gap-3 sm:pb-6 md:flex-row md:flex-wrap md:items-end md:justify-between")
      }
      ref={hostRef}
    >
      <div className="page-head-text min-w-0 md:flex-1 md:basis-72">
        {showBack && (
          <button
            type="button"
            onClick={() => { void goBack(); }}
            aria-label="Back"
            title="Back"
            className="mb-1.5 flex h-8 w-8 max-sm:h-11 max-sm:w-11 shrink-0 items-center justify-center rounded-full border border-border bg-surface text-ink-muted transition-[color,border-color,transform] motion-safe:hover:-translate-x-0.5 hover:border-accent/50 hover:text-accent sm:mb-2"
          >
            <ArrowLeft size={14} strokeWidth={2.2} />
          </button>
        )}
        {eyebrow && (
          <div className="mb-1.5 flex items-center gap-2 sm:mb-2">
            <span className="h-px w-5 bg-accent sm:w-6" />
            <span className="font-mono text-[10.5px] font-semibold uppercase tracking-brand text-accent sm:text-[10px]">
              {eyebrow}
            </span>
            {eyebrowMeta != null && (
              <>
                <span aria-hidden className="text-[11px] leading-none text-ink-muted">
                  ·
                </span>
                <span className="font-mono text-[11px] text-ink-muted">{eyebrowMeta}</span>
              </>
            )}
          </div>
        )}
        <h1
          className={
            titleSize === "sm"
              ? "font-display text-[15px] font-extrabold leading-tight tracking-tight text-ink max-[359px]:text-[14px] sm:text-[16px] lg:text-[17px]"
              : "font-display text-[19px] font-extrabold leading-tight tracking-tight text-ink max-[359px]:text-[17px] sm:text-[26px] lg:text-[28px]"
          }
        >
          {title}
        </h1>
        {description && (
          <p className="mt-1 max-w-2xl text-[12px] leading-relaxed text-ink-secondary sm:mt-1.5 sm:text-sm">
            {description}
          </p>
        )}
      </div>
      {hasActions && (
        <div className="flex max-w-full flex-wrap items-center gap-1.5 sm:gap-2 md:shrink-0">
          {actions}
          {hasSecondary && (
            <div className={hasSingleSecondary ? "flex items-center gap-1.5 sm:gap-2" : "hidden items-center gap-1.5 sm:flex sm:gap-2"}>
              {secondary.map((it, i) => {
                const Icon = it.icon;
                return (
                  <button
                    key={i}
                    type="button"
                    onClick={it.onClick}
                    className="inline-flex h-11 items-center gap-1.5 rounded-md border border-border bg-surface px-3 text-[11px] font-semibold uppercase sm:h-9 tracking-wider text-ink-secondary transition-colors hover:border-accent/40 hover:bg-accent-soft/50 hover:text-accent"
                  >
                    <Icon size={13} />
                    {it.label}
                  </button>
                );
              })}
            </div>
          )}
          {primaryAction}
          {hasSecondary && !hasSingleSecondary && (
            <div className="sm:hidden">
              <RowActionsMenu items={secondary} title="More actions" size={44} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
