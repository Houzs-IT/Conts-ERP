import { Link } from "react-router-dom";
import { PageHeader } from "../components/Layout";
import { useAuth } from "../auth/AuthContext";

/** The old System Health address, kept because old emails and bookmarks open it. */
export function SystemHealthMoved() {
  const { pageAccess } = useAuth();
  return (
    <div className="space-y-5">
      <PageHeader eyebrow="System" title="System health moved" />
      <div className="space-y-4 rounded-lg border border-border bg-surface px-5 py-5 text-[13px] text-ink shadow-stone">
        <p>System health is now in IT Support, together with every other system. It opens for the IT team.</p>
        <p className="flex flex-wrap gap-x-5 gap-y-2 font-semibold text-primary">
          <a className="underline underline-offset-[3px]" href="https://support.houzscentury.com/health" target="_blank" rel="noopener noreferrer">
            Open System health in IT Support
          </a>
          {pageAccess("system_health") !== "none" && (
            <Link className="underline underline-offset-[3px]" to="/audit-trail">Who changed what (stayed here)</Link>
          )}
        </p>
      </div>
    </div>
  );
}
