// Conts only (not part of Houzs's code): Staff emails — /scm/staff-emails (finance, 11 Dec 2026: "a setup for staff email
// for us to refer"; 0467). Each staff member's email as finance keeps it, else the email they sign in with. Payment
// vouchers shows the requester's beside the Requester column. Ledger full only, as Staff bank details.
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { PageHeader } from "../components/Layout";
import { Button } from "../components/Button";
import { DataTable, type Column } from "../components/DataTable";
import { authedFetch } from "../vendor/scm/lib/authed-fetch";
import styles from "../pages/scm/SalesOrderDetail.module.css";
import { userErrorText } from "../lib/error-sentences";

export type StaffEmailRow = { userId: string; name: string; department: string | null; email: string | null; source: "finance" | "login" | null };

const KEY = ["conts-staff-emails"];
const SOURCE: Record<string, string> = { finance: "Finance", login: "Sign-in email" };

export function StaffEmails() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: KEY, queryFn: () => authedFetch<{ staff: StaffEmailRow[] }>("/accounting/staff-emails") });
  const [editing, setEditing] = useState<StaffEmailRow | null>(null);
  const [email, setEmail] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const save = useMutation({
    mutationFn: (v: { userId: string; email: string }) =>
      authedFetch(`/accounting/staff-email/${encodeURIComponent(v.userId)}`, { method: "PUT", body: JSON.stringify({ email: v.email }) }),
    onSuccess: () => {
      setEditing(null);
      void qc.invalidateQueries({ queryKey: KEY });
      void qc.invalidateQueries({ queryKey: ["payment-vouchers"] });
    },
    onError: (error) => setNote(userErrorText(error, "Not saved.")),
  });
  const open = (s: StaffEmailRow) => { setNote(null); setEditing(s); setEmail(s.source === "finance" ? s.email ?? "" : ""); };

  const columns: Column<StaffEmailRow>[] = [
    { key: "name", label: "Staff", render: (s) => <span style={{ fontWeight: 600 }}>{s.name}</span>, getValue: (s) => s.name },
    { key: "dept", label: "Department", render: (s) => s.department ?? "—", getValue: (s) => s.department ?? "" },
    { key: "email", label: "Email", render: (s) => (s.email ? <a href={`mailto:${s.email}`} className="underline">{s.email}</a> : <span className="text-err">No email</span>), getValue: (s) => s.email ?? "" },
    { key: "source", label: "From", render: (s) => (s.source ? SOURCE[s.source] : "—"), getValue: (s) => (s.source ? SOURCE[s.source] : "") },
    { key: "edit", label: "", render: (s) => <Button className="h-8" variant="secondary" onClick={() => open(s)}>{s.email ? "Change" : "Add"}</Button>, exportValue: () => null },
  ];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <PageHeader eyebrow="Finance" title="Staff emails"
        description="Each staff member's email for finance to refer to. Saved here, it is used before the email they sign in with, and shows on Payment vouchers beside the requester." />
      {editing && (
        <section className={styles.card} style={{ padding: 16, display: "flex", flexDirection: "column", gap: 10, maxWidth: 560 }} aria-label={`Email of ${editing.name}`}>
          <div style={{ fontWeight: 700 }}>{editing.name}</div>
          <label className={styles.field}>
            <span className={styles.fieldLabel}>Email</span>
            <input className={styles.fieldInput} type="email" value={email} placeholder={editing.source === "login" ? editing.email ?? "" : "name@example.com"}
              onChange={(e) => setEmail(e.target.value)} />
          </label>
          <div className="text-xs" style={{ color: "var(--fg-muted)" }}>Leave it empty to use the email they sign in with.</div>
          {note && <div role="alert" className="text-err">{note}</div>}
          <div style={{ display: "flex", gap: 8 }}>
            <Button className="h-8" disabled={save.isPending} onClick={() => save.mutate({ userId: editing.userId, email: email.trim() })}>Save</Button>
            <Button className="h-8" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
          </div>
        </section>
      )}
      <DataTable<StaffEmailRow>
        tableId="conts-staff-emails"
        columns={columns}
        rows={q.data?.staff ?? null}
        loading={q.isLoading}
        error={q.isError ? "The staff did not load." : null}
        emptyLabel="No staff."
        getRowKey={(s) => s.userId}
      />
    </div>
  );
}
