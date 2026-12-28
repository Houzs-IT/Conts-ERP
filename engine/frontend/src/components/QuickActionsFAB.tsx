import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useLocation, useNavigate } from "react-router-dom";
import { Plus, ShoppingCart, Wrench, FolderPlus, X } from "lucide-react";
import { useAuth } from "../auth/AuthContext";
import { quickActionAccess, canCreateEvent } from "../auth/salesAccess";
import { cn } from "../lib/utils";

export function QuickActionsFAB() {
  const { user, can, pageAccess } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [open, setOpen] = useState(false);

  useEffect(() => {
    setOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  if (!user) return null;
  if (location.pathname.startsWith("/driver")) return null;

  const { canNewSo, canNewCase } = quickActionAccess(user, can, pageAccess);
  const canNewProject = canCreateEvent(user);

  const actions: Array<{
    key: "so" | "case" | "project";
    label: string;
    icon: typeof ShoppingCart;
    to: string;
    tone: "primary" | "secondary";
  }> = [];
  if (canNewSo) {
    actions.push({
      key: "so",
      label: "New Sales Order",
      icon: ShoppingCart,
      to: "/scm/sales-orders/new",
      tone: "primary",
    });
  }
  if (canNewCase) {
    actions.push({
      key: "case",
      label: "New Service Case",
      icon: Wrench,
      to: "/assr?view=cases&new=1",
      tone: "secondary",
    });
  }
  if (canNewProject) {
    actions.push({
      key: "project",
      label: "New Project",
      icon: FolderPlus,
      to: "/projects?view=list&new=1",
      tone: "secondary",
    });
  }

  if (actions.length === 0) return null;

  const onFabClick = () => {
    if (actions.length === 1) {
      navigate(actions[0].to);
      return;
    }
    setOpen((o) => !o);
  };

  const node = (
    <>
      {open && (
        <div
          className="fixed inset-0 z-30"
          onClick={() => setOpen(false)}
          aria-hidden
        />
      )}

      {open && (
        <div
          className={cn(
            "fixed z-40 flex flex-col items-end gap-2",
            "right-4 bottom-[calc(9.5rem+env(safe-area-inset-bottom))]",
            "lg:right-5 lg:bottom-[76px]",
          )}
        >
          {actions.map((a, i) => {
            const Icon = a.icon;
            return (
              <button
                key={a.key}
                onClick={() => {
                  setOpen(false);
                  navigate(a.to);
                }}
                className={cn(
                  "group flex items-center gap-2 rounded-full pl-3 pr-4 shadow-slab transition-all duration-200 hover:scale-[1.02] active:scale-95",
                  "h-10 lg:h-11",
                  a.tone === "primary"
                    ? "bg-primary text-white hover:bg-primary-ink"
                    : "bg-surface text-ink border border-border hover:border-primary/50",
                )}
                style={{
                  animation: `qa-fab-in 180ms ease-out ${i * 40}ms both`,
                }}
              >
                <span
                  className={cn(
                    "inline-flex h-6 w-6 items-center justify-center rounded-full",
                    a.tone === "primary" ? "bg-white/15" : "bg-primary/10 text-primary",
                  )}
                >
                  <Icon size={14} strokeWidth={2} />
                </span>
                <span className="text-[13px] font-semibold tracking-tight whitespace-nowrap">
                  {a.label}
                </span>
              </button>
            );
          })}
        </div>
      )}

      <button
        onClick={onFabClick}
        aria-label={
          actions.length === 1
            ? actions[0].label
            : open
              ? "Close quick actions"
              : "Quick actions"
        }
        title={
          actions.length === 1
            ? actions[0].label
            : open
              ? "Close"
              : "Quick actions"
        }
        aria-expanded={actions.length > 1 ? open : undefined}
        className={cn(
          "fixed right-4 z-40 inline-flex h-12 w-12 items-center justify-center rounded-full bg-synced text-white shadow-slab",
          "transition-all duration-200 hover:scale-105 hover:brightness-110 active:scale-95",
          "bottom-[calc(theme(spacing.24)+env(safe-area-inset-bottom))] lg:bottom-5 lg:right-5",
          open && "rotate-45",
        )}
      >
        {open ? <X size={22} strokeWidth={2.4} /> : <Plus size={22} strokeWidth={2.4} />}
      </button>
    </>
  );

  if (typeof document === "undefined") return null;
  return createPortal(node, document.body);
}
