// Conts only (not part of Houzs's code): "Turn into contract" on a renovation job that was entered as an ordinary sales
// order (owner, 19 Dec 2026). Such an order has no customer account and no advance account of its own, so its payments
// could not be booked, or sat on the customer it was copied from. Finance opens the check: the accounts the contract
// takes, what AutoCount had booked, what posts, what happens to each payment, and anything that stops it. Nothing
// changes until it is turned; the order keeps its number, lines, purchase orders, payments and payment terms.
//
// AutoCount's own accounts for the unit are chosen on opening when there is exactly one of each: a job AutoCount booked
// and turned as a new one would be in the books twice.
import { useEffect, useState, type ReactNode } from "react";
import { FilePenLine } from "lucide-react";
import { useAuth } from "../auth/AuthContext";
import { Button } from "../components/Button";
import { ModalOverlay } from "../components/scm-v2/DocumentRelationshipMapModal";
import { contractPostingWarning, refusalOf } from "../lib/renovation/api";
import { formatDate } from "../lib/utils";
import { useSoRooms } from "../pages/projects/renovation/customerPropertyApi";
import { ErrorBanner, Field, inputCls, MoneyInput, pctLabel, rm } from "../pages/renovation/shared";
import { SearchCombo, type ComboOption } from "../vendor/scm/components/SearchCombo";
import { leafAccounts, useAccounts } from "../vendor/scm/lib/accounting-queries";
import { serviceConfirm } from "../vendor/scm/lib/dialog-service";
import { useDebtors } from "./debtorQueries";
import { useTurnOrder, useTurnPreview, type NamedAccount, type RebookedPayment, type TurnChoice, type TurnPayment, type TurnPreview, type TurnResult } from "./turnOrderApi";

/** Confirmed, or confirmed with all its goods already in stock: what the server turns. */
const CONFIRMED_STATUSES: readonly string[] = ["CONFIRMED", "READY_TO_SHIP"];
const NEW_ACCOUNTS: TurnChoice = { customerCode: null, advanceAccountCode: null, receivedSen: null };
/** A payment the books still have on another customer, or not at all. */
const isLeft = (p: TurnPayment): boolean => p.step === "move" || p.step === "book";

/** The button beside the order's other actions. On a contract turned here it comes back only while a payment is left. */
export function TurnOrderButton({ docNo, soKind, status, turned }: { docNo: string; soKind: string | null | undefined; status: string; turned: boolean }) {
  const { can } = useAuth();
  const [isOpen, setIsOpen] = useState(false);
  const finance = can("scm.payment_voucher.post");
  const contract = soKind === "RENOVATION";
  const ordinary = finance && !contract && CONFIRMED_STATUSES.includes(status);
  const order = useSoRooms(docNo, ordinary);
  const books = useTurnPreview(docNo, NEW_ACCOUNTS, finance && contract && turned);
  const left = contract && turned && (books.data?.preview.payments ?? []).some(isLeft);
  return (
    <>
      {((ordinary && order.data?.project) || (finance && left)) && (
        <Button variant="secondary" icon={<FilePenLine size={14} />} onClick={() => setIsOpen(true)}>{contract ? "Finish payments" : "Turn into contract"}</Button>
      )}
      {isOpen && <TurnOrderDialog docNo={docNo} onClose={() => setIsOpen(false)} />}
    </>
  );
}

export function TurnOrderDialog({ docNo, onClose }: { docNo: string; onClose: () => void }) {
  const [choice, setChoice] = useState<TurnChoice>(NEW_ACCOUNTS);
  const [isMatched, setIsMatched] = useState(false);
  const [done, setDone] = useState<TurnResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const check = useTurnPreview(docNo, choice, true);
  const turn = useTurnOrder(docNo);
  const p = check.data?.preview;

  /* Once, from a fresh check: the answer kept from an earlier opening may not know the accounts yet. */
  useEffect(() => {
    if (isMatched || !p || p.turned || check.isFetching) return;
    setIsMatched(true);
    const only = (rows: NamedAccount[]): string | null => (rows.length === 1 ? rows[0]!.code : null);
    setChoice((c) => ({ ...c, customerCode: only(p.suggestions.customers), advanceAccountCode: only(p.suggestions.advances) }));
  }, [isMatched, p, check.isFetching]);

  /* What is on screen must be the check of what is chosen, not the one before it. */
  const isChecked = (isMatched || Boolean(p?.turned)) && !check.isFetching && !check.isPlaceholderData && !check.isError;
  const left = (p?.payments ?? []).filter(isLeft).length;
  const canGo = isChecked && p?.problems.length === 0 && !turn.isPending && (!p.turned || left > 0);

  const go = async () => {
    if (!p) return;
    if (!p.turned && !(await serviceConfirm({
      title: `Turn ${docNo} into a renovation contract?`, body: "It cannot be turned back into an ordinary order.", confirmLabel: "Turn into contract",
    }))) return;
    setError(null);
    try {
      setDone(await turn.mutateAsync({ ...choice, version: p.version }));
    } catch (e) {
      setError(refusalOf(e).message);
      void check.refetch();
    }
  };

  return (
    <ModalOverlay open onClose={onClose} size="lg" title={p?.turned && !done ? `Payments of ${docNo}` : `Turn ${docNo} into a renovation contract`} icon={<FilePenLine size={16} />}
      footer={(
        <div className="flex w-full flex-wrap items-center justify-end gap-2">
          {turn.isPending && <span className="mr-auto text-[12.5px] text-ink-muted">Working…</span>}
          <Button variant="secondary" onClick={onClose}>{done ? "Close" : "Cancel"}</Button>
          {(!done || left > 0) && <Button disabled={!canGo} onClick={() => void go()}>{p?.turned ? "Finish payments" : "Turn into contract"}</Button>}
        </div>
      )}>
      <div className="space-y-4 text-[13px] text-ink">
        <ErrorBanner error={error ?? (check.isError ? refusalOf(check.error).message : null)} />
        {done && <TurnDone docNo={docNo} result={done} payments={p?.payments ?? []} />}
        {!p && check.isLoading && <p className="text-ink-muted">Checking…</p>}
        {p && !done && !p.turned && (
          <>
            <p className="text-[12.5px] text-ink-secondary">
              The order keeps its number, lines, purchase orders, payments and payment schedule. It gets its own customer account and advance account, and goes into the ledger as a contract.
            </p>
            <TurnAccounts preview={p} choice={choice} onChoose={(c) => { setError(null); setChoice({ ...choice, ...c }); }} />
          </>
        )}
        {/* Above the figures, so that a held button says why without scrolling. */}
        {p && !done && p.problems.length > 0 && (
          <ul aria-label="Problems" className="list-disc space-y-1 rounded-lg border border-err/30 bg-err-bg py-2 pl-7 pr-3 text-[12.5px] text-err">
            {p.problems.map((x) => <li key={x}>{x}</li>)}
          </ul>
        )}
        {p && !done && !p.turned && <TurnEffect preview={p} />}
        {p && !done && <TurnPayments payments={p.payments} />}
      </div>
    </ModalOverlay>
  );
}

/** The two accounts and what AutoCount collected: all three stay blank for a job AutoCount never had. */
function TurnAccounts({ preview: p, choice, onChoose }: { preview: TurnPreview; choice: TurnChoice; onChoose: (c: Partial<TurnChoice>) => void }) {
  const debtors = useDebtors();
  const accounts = useAccounts();
  const option = (code: string, name: string): ComboOption => ({ value: code, label: `${code} · ${name}` });
  const customers = (debtors.data?.controls ?? []).filter((c) => c.code === p.control).flatMap((c) => c.debtors).filter((d) => d.is_active).map((d) => option(d.code, d.name));
  const advances = leafAccounts(accounts.data?.accounts ?? []).filter((a) => a.account_code !== p.advanceParent && a.account_code.startsWith(p.advanceParent.slice(0, 4)))
    .map((a) => option(a.account_code, a.account_name));
  const blank: ComboOption = { value: "", label: "New account" };
  /* The chosen one stays readable while its list is still loading. */
  const listed = (rows: ComboOption[], chosen: { code: string | null; name: string }): ComboOption[] =>
    [blank, ...(chosen.code && !rows.some((r) => r.value === chosen.code) ? [option(chosen.code, chosen.name)] : []), ...rows];
  const missed = [
    ...p.suggestions.customers.filter((a) => a.code !== choice.customerCode).map((a) => ({ ...a, take: { customerCode: a.code } })),
    ...p.suggestions.advances.filter((a) => a.code !== choice.advanceAccountCode).map((a) => ({ ...a, take: { advanceAccountCode: a.code } })),
  ];
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Customer account" hint={choice.customerCode ? undefined : `Opens "${p.customer.name}"`}>
          <SearchCombo fill className={inputCls} aria-label="Customer account" options={listed(customers, p.customer)} value={choice.customerCode ?? ""} onChange={(v) => onChoose({ customerCode: v || null })} />
        </Field>
        <Field label="Advance account" hint={choice.advanceAccountCode ? undefined : `Opens "${p.advance.name}" under ${p.advanceParent}`}>
          <SearchCombo fill className={inputCls} aria-label="Advance account" options={listed(advances, p.advance)} value={choice.advanceAccountCode ?? ""} onChange={(v) => onChoose({ advanceAccountCode: v || null })} />
        </Field>
        {(choice.customerCode || choice.receivedSen !== null || p.recordedReceivedSen !== null) && (
          <Field label="Collected in AutoCount (RM)" hint="Before go-live. Leave it blank when AutoCount had nothing.">
            <MoneyInput nullable ariaLabel="Collected in AutoCount (RM)" value={choice.receivedSen ?? p.recordedReceivedSen} onChange={(sen) => onChoose({ receivedSen: sen })} />
          </Field>
        )}
      </div>
      {missed.map((a) => (
        <p key={a.code} className="flex flex-wrap items-center gap-2 text-[12.5px] text-warning-text">
          <span>{a.code} {a.name} carries this unit and no order uses it. Choose it if AutoCount had this job.</span>
          <button type="button" className="font-semibold underline" onClick={() => onChoose(a.take)}>Use {a.code}</button>
        </p>
      ))}
    </div>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5 sm:flex-row sm:gap-3">
      <dt className="w-40 shrink-0 text-[12.5px] text-ink-muted">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}

/** What posts for the contract itself, in one sentence. */
export function postsSentence(p: Pick<TurnPreview, "posts" | "autocount">): string {
  if (!p.posts) return "";
  const { how, amountSen, date } = p.posts;
  const posts = `${rm(amountSen)} on ${formatDate(date)}`;
  if (how === "signed") return `The whole contract posts: ${posts}.`;
  if (!p.autocount) return `The whole contract posts: ${posts}, the first day after go-live. The order is older than that.`;
  return how === "nothing" ? "AutoCount booked all of it. Nothing more posts." : `AutoCount booked ${rm(p.autocount.bookedSen)}. Only the difference posts: ${posts}.`;
}

function TurnEffect({ preview: p }: { preview: TurnPreview }) {
  const isOthers = p.account !== null && p.account.code !== p.customer.code;
  return (
    <dl className="space-y-1.5" aria-label="What the contract becomes">
      <Fact label="Contract">{rm(p.contractSen)} · {formatDate(p.soDate)}{p.brand ? ` · ${p.brand}` : ""}</Fact>
      <Fact label="Areas">{p.areas.map((a) => `${a.heading} (${a.lines})`).join(", ") || "—"}</Fact>
      <Fact label="Payment schedule">{p.instalments.map((i) => pctLabel(i.pctBp)).join(" / ") || "—"}</Fact>
      {isOthers && <Fact label="Account on it now"><span className="text-warning-text">{p.account?.code} {p.account?.name ?? ""}: it comes off this order.</span></Fact>}
      <Fact label="AutoCount">
        {p.autocount
          ? `Booked ${rm(p.autocount.bookedSen)}: collected ${rm(p.autocount.receivedSen)}, still owed ${rm(p.autocount.owedSen)}. Taken to income ${rm(p.autocount.incomeSen)}, left in advance ${rm(p.autocount.advanceSen)}.`
          : "Had nothing on this job."}
      </Fact>
      <Fact label="Ledger">{postsSentence(p)}</Fact>
    </dl>
  );
}

const STEP: Record<TurnPayment["step"], (p: TurnPayment) => string> = {
  kept: () => "Already on this customer",
  move: (p) => `Moves to this customer${p.partyCode ? ` from ${p.partyCode} ${p.partyName ?? ""}`.trimEnd() : ""}${p.bankMatched ? ", its bank match with it" : ""}`,
  book: () => "Booked now: confirmed, but never in the ledger",
  waiting: () => "Waits for finance to confirm, as now",
};

function TurnPayments({ payments }: { payments: TurnPayment[] }) {
  if (payments.length === 0) return <p className="text-ink-muted">No payments on this order.</p>;
  return (
    <div className="overflow-x-auto">
      <table aria-label="Payments" className="w-full text-[12.5px]">
        <thead>
          <tr className="border-b border-border-subtle text-left text-ink-muted">
            <th className="py-1.5 pr-3 font-semibold">Paid on</th><th className="px-3 py-1.5 text-right font-semibold">Amount</th><th className="px-3 py-1.5 font-semibold">Receipt</th><th className="py-1.5 pl-3 font-semibold">What happens</th>
          </tr>
        </thead>
        <tbody>
          {payments.map((x) => (
            <tr key={x.id} className="border-b border-border-subtle align-top">
              <td className="whitespace-nowrap py-1.5 pr-3">{formatDate(x.paidOn)}</td>
              <td className="whitespace-nowrap px-3 py-1.5 text-right tabular-nums">{rm(x.amountSen)}</td>
              <td className="whitespace-nowrap px-3 py-1.5">{x.receiptNo ?? "—"}</td>
              <td className="min-w-[14rem] py-1.5 pl-3">{STEP[x.step](x)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const OUTCOME: Record<RebookedPayment["status"], (p: RebookedPayment) => string> = {
  kept: () => "already on this customer",
  moved: (p) => `moved to this customer (${p.jeNo ?? "—"})`,
  booked: (p) => `booked (${p.jeNo ?? "—"})`,
  waiting: () => "waits for finance to confirm",
  not_booked: (p) => `not booked: ${p.reason ?? "no reason given"}`,
  failed: (p) => `not done: ${p.reason ?? "no reason given"}`,
};

/** What was done, each payment by name, and anything that did not go through. */
function TurnDone({ docNo, result, payments }: { docNo: string; result: TurnResult; payments: TurnPayment[] }) {
  const warning = contractPostingWarning(result.posting);
  const paidOn = new Map(payments.map((x) => [x.id, x.paidOn]));
  const rows = result.payments.ok ? result.payments.payments : [];
  return (
    <div className="space-y-2" role="status">
      <p className="font-semibold">{docNo} is a renovation contract.</p>
      {rows.length > 0 && (
        <ul aria-label="Payments done" className="list-disc space-y-1 pl-5">
          {rows.map((x) => (
            <li key={x.paymentId} className={x.status === "failed" || x.status === "not_booked" ? "text-err" : undefined}>
              {rm(x.amountSen)}{paidOn.has(x.paymentId) ? ` (${formatDate(paidOn.get(x.paymentId))})` : ""}: {OUTCOME[x.status](x)}
            </li>
          ))}
        </ul>
      )}
      <ErrorBanner error={result.payments.ok ? null : `The payments were not moved: ${result.payments.reason}`} />
      <ErrorBanner error={warning} />
    </div>
  );
}
