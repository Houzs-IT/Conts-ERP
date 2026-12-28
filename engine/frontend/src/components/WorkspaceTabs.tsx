import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { X } from "lucide-react";
import { cn } from "../lib/utils";
import {
  activateWorkspaceTab,
  closeWorkspaceTab,
  getWorkspaceTabsSnapshot,
  moveWorkspaceTab,
  recordWorkspaceVisit,
  sectionKeyFor,
  subscribeWorkspaceTabs,
  workspaceTabLabel,
} from "../lib/workspaceTabs";

export function WorkspaceTabs() {
  const location = useLocation();
  const navigate = useNavigate();
  const { tabs, activeId } = useSyncExternalStore(
    subscribeWorkspaceTabs,
    getWorkspaceTabsSnapshot,
    getWorkspaceTabsSnapshot,
  );
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const draggingRef = useRef<string | null>(null);

  useEffect(() => {
    recordWorkspaceVisit(location.pathname, location.search);
  }, [location.pathname, location.search]);

  function close(id: string) {
    const { navigateTo } = closeWorkspaceTab(id);
    if (navigateTo !== null) navigate(navigateTo);
  }

  return (
    <div
      role="tablist"
      aria-label="Open pages"
      className="thin-scroll flex h-full min-w-0 flex-1 items-stretch gap-0.5 overflow-x-auto overflow-y-hidden"
      onDragOver={(e) => {
        if (draggingRef.current !== null) e.preventDefault();
      }}
      onDrop={(e) => {
        if (draggingRef.current !== null) e.preventDefault();
      }}
    >
      {tabs.map((tab, index) => {
        const isActive = tab.id === activeId;
        const label = workspaceTabLabel(sectionKeyFor(tab.href));
        return (
          <div
            key={tab.id}
            draggable
            onDragStart={(e) => {
              e.dataTransfer.setData("text/plain", tab.id);
              e.dataTransfer.effectAllowed = "move";
              draggingRef.current = tab.id;
              setDraggingId(tab.id);
            }}
            onDragEnd={() => {
              draggingRef.current = null;
              setDraggingId(null);
            }}
            onDragOver={(e) => {
              const dragged = draggingRef.current;
              if (dragged === null) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = "move";
              if (dragged === tab.id) return;
              const rect = e.currentTarget.getBoundingClientRect();
              const after = e.clientX > rect.left + rect.width / 2;
              const from = tabs.findIndex((t) => t.id === dragged);
              moveWorkspaceTab(dragged, index + (after ? 1 : 0) - (from < index ? 1 : 0));
            }}
            onDrop={(e) => {
              if (draggingRef.current !== null) e.preventDefault();
            }}
            onMouseDown={(e) => {
              if (e.button === 1) e.preventDefault();
            }}
            onAuxClick={(e) => {
              if (e.button === 1) {
                e.preventDefault();
                close(tab.id);
              }
            }}
            className={cn(
              "group relative flex shrink-0 items-center transition-colors",
              isActive ? "text-primary-ink" : "text-ink-secondary hover:text-ink",
              draggingId === tab.id && "opacity-50",
            )}
          >
            <Link
              to={tab.href}
              role="tab"
              aria-selected={isActive}
              data-tab-id={tab.id}
              draggable={false}
              onClick={(e) => {
                if (e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) {
                  activateWorkspaceTab(tab.id);
                }
              }}
              className={cn(
                "flex max-w-[13rem] items-center self-center truncate py-2 pl-[15px] pr-0.5 text-[13px] leading-none",
                isActive ? "font-semibold" : "font-medium",
              )}
            >
              {label}
            </Link>
            <button
              type="button"
              tabIndex={-1}
              onClick={() => close(tab.id)}
              title="Close tab"
              aria-label={`Close ${label}`}
              className={cn(
                "mr-1.5 flex h-[18px] w-[18px] items-center justify-center self-center rounded-[5px] transition-colors hover:bg-surface-2 hover:text-ink-secondary",
                isActive ? "text-ink-muted" : "text-transparent group-hover:text-ink-muted",
              )}
            >
              <X size={11} strokeWidth={2.5} />
            </button>
            {isActive && (
              <span className="absolute inset-x-[11px] bottom-0 h-[2.5px] rounded-[2px] bg-primary" />
            )}
          </div>
        );
      })}
    </div>
  );
}
