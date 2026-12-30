// Conts only: the store review copy asks no AI service.
/** One answer per kind of reading, in the shape the app's parser reads. No file is read, and each says it is a demo. The
 *  supplier, amount and number come from the file's fingerprint: the same file always gives the same ones, and another
 *  file others, so a second paper is not taken for the first. */
export const DEMO = "Demo answer";

const today = () => new Date(Date.now() + 8 * 3_600_000).toISOString().slice(0, 10);

/** `no`, `party` and `amount` are the file's own (see fingerprint). */
type Ask = { text: string; no: string; party: number; amount: number };

const supplier = ({ party }: Ask) => `${DEMO} Supplier ${party}`;

function translations({ text }: Ask): unknown {
  const at = text.indexOf("target languages:\n\n");
  let notice = { title: "", body: "" };
  try {
    notice = JSON.parse(text.slice(at + "target languages:\n\n".length)) as typeof notice;
  } catch {
    notice = { title: "", body: "" };
  }
  const one = { title: `[${DEMO}] ${notice.title}`, body: notice.body };
  return { en: one, ms: one, zh: one, bn: one };
}

function allowed({ text }: Ask, heading: string): string[] {
  const block = text.split(`=== ${heading} (`)[1]?.split("\n\n")[0] ?? "";
  return block.split("\n").slice(1).filter((row) => row.includes(" | ")).map((row) => row.split(" | ")[0]!);
}

function paymentReceipt(ask: Ask): unknown {
  const reason = `${DEMO}: nothing was read from the picture.`;
  const match = (value: string | undefined) => (value ? { value, confidence: 0.5, reason } : null);
  const methods = allowed(ask, "PAYMENT METHODS");
  const method = methods.find((m) => m === "Merchant") ?? methods[0];
  return {
    paymentMethodMatch: match(method),
    bankMatch: method === "Merchant" ? match(allowed(ask, "MERCHANT BANKS")[0]) : null,
    onlineTypeMatch: null,
    installmentPlanMatch: null,
    approvalCode: `DEMO ${ask.no}`,
    amountRm: ask.amount,
    paidAt: today(),
  };
}

/** `marker` is a phrase of the prompt the app sends; `answer` is the JSON (or text) its parser expects back. */
export const AI_ANSWERS: ReadonlyArray<{ kind: string; marker: string; answer: (ask: Ask) => unknown }> = [
  {
    kind: "sales order learning",
    marker: "You are reviewing extraction sessions",
    answer: () => `GENERAL:\n- ${DEMO}: nothing was learnt, this is a demonstration copy.`,
  },
  {
    kind: "sales order slip",
    marker: "HANDWRITTEN showroom sale-order slips",
    answer: () => ({
      customerName: `${DEMO} Customer`,
      phones: ["000-0000000"],
      deliveryDate: today(),
      totalRm: 1200,
      lines: [{ rawText: `${DEMO}: sample bedframe, queen`, qtyGuess: 1, priceRmGuess: 1200 }],
      images: [],
      payments: [],
    }),
  },
  {
    kind: "goods received",
    marker: "supplier DELIVERY ORDER documents",
    answer: (ask) => ({
      supplierName: supplier(ask), poNo: null, doNo: `DEMO-DO-${ask.no}`, deliveryDate: today(),
      lines: [{ itemCode: "DEMO-ITEM", barcode: null, description: `${DEMO}: sample item`, qty: 1, poNo: null, rack: null }],
    }),
  },
  {
    kind: "supplier invoice",
    marker: "SUPPLIER INVOICE (a printed bill",
    answer: (ask) => ({
      supplierName: supplier(ask), supplierCode: null, invoiceNumber: `DEMO-INV-${ask.no}`, invoiceDate: today(), poNo: null,
      doNo: null, salesTax: 0, totalAmount: ask.amount,
      lines: [{ itemCode: "DEMO-ITEM", articleNo: null, description: `${DEMO}: sample item`, qty: 1, unitPrice: ask.amount, salesTax: null, lineTotal: ask.amount }],
    }),
  },
  {
    kind: "stock take sheet",
    marker: "printed STOCK TAKE count sheet",
    answer: () => ({ takeNo: null, rows: [{ no: 1, itemCode: DEMO, counted: 1, rack: null, unclear: true }] }),
  },
  {
    kind: "payment receipt",
    marker: "CARD-TERMINAL / payment receipt",
    answer: paymentReceipt,
  },
  {
    kind: "workshop bill",
    marker: "workshop documents for a lorry fleet",
    answer: ({ no, party, amount }) => ({
      docKind: "INVOICE", docNo: `DEMO-WS-${no}`, docDate: today(), workshopName: `${DEMO} Workshop ${party}`, totalRm: amount,
      lines: [{ section: "LABOUR", lineNo: 1, description: `${DEMO}: sample service`, qty: 1, unitPriceRm: amount, amountRm: amount }],
      warnings: [`${DEMO}: nothing was read from the file.`], confidence: 0.5,
    }),
  },
  {
    kind: "incoming bill",
    marker: "ONE incoming bill/invoice",
    answer: (ask) => ({
      vendorName: supplier(ask), documentKind: "invoice", invoiceNumber: `DEMO-BILL-${ask.no}`, invoiceDate: today(), currency: "MYR",
      totalRm: ask.amount, lines: [{ description: `${DEMO}: sample charge`, amountRm: ask.amount }], summary: `${DEMO}: nothing was read from the file.`,
    }),
  },
  {
    kind: "utility bill",
    marker: "ONE page of a Malaysian utility bill",
    answer: ({ no, amount }) => ({
      kind: "other", provider: `${DEMO} Utility`, billMonth: today().slice(0, 7), periodFrom: "", periodTo: "",
      dueDate: today(), amountDue: amount.toFixed(2), currentCharges: amount.toFixed(2), rounding: "", pageNo: "1", pageCount: "1",
      accountNoVisible: `DEMO-ACCOUNT-${no}`, accountNoFull: "", deposit: "", invoiceNo: `DEMO-UT-${no}`, premiseAddress: "",
      buildingName: "", unitText: "", ownerName: "", meterPrevious: "", meterCurrent: "",
      confidenceNotes: `${DEMO}: nothing was read from the file.`,
    }),
  },
  {
    kind: "organiser schedule",
    marker: "ORGANIZER's event schedule",
    answer: () => ({ organizer: `${DEMO} Organiser`, events: [{ venue: `${DEMO} Hall`, startDate: today(), endDate: today(), status: "active" }] }),
  },
  {
    kind: "setup invoice",
    marker: "booth / setup / renovation INVOICE",
    answer: () => ({ vendor: `${DEMO} Contractor`, currency: "RM", totalRM: 500, items: [{ description: `${DEMO}: booth setup`, amountRM: 500 }] }),
  },
  {
    kind: "floor plan size",
    marker: "BOOTH FLOOR PLAN",
    answer: () => ({ total_sqm: null, method: "none", evidence: `${DEMO}: nothing was read from the plan.`, booth_count: null, confidence: "low" }),
  },
  { kind: "translation", marker: "translator for an interior/exhibition", answer: translations },
  { kind: "assistant routing", marker: "router of an ERP assistant", answer: () => ({ ask: [] }) },
];

const OTHERWISE = `${DEMO}: this is a demonstration copy, so no AI service was asked. On the live system the assistant answers from your own records.`;

function promptText(body: { system?: unknown; messages?: unknown }): string {
  const parts: string[] = [];
  const take = (v: unknown) => {
    if (typeof v === "string") parts.push(v);
    else if (Array.isArray(v)) for (const block of v) take((block as { text?: unknown } | null)?.text);
  };
  take(body.system);
  if (Array.isArray(body.messages)) for (const m of body.messages) take((m as { content?: unknown } | null)?.content);
  return parts.join("\n");
}

/** Every picture and PDF of the question, as sent. */
function filesOf(messages: unknown): string {
  const blocks = (Array.isArray(messages) ? messages : []).flatMap((m) => (m as { content?: unknown } | null)?.content ?? []);
  return blocks.map((b) => (b as { source?: { data?: unknown } } | null)?.source?.data).filter((d) => typeof d === "string").join("|");
}

async function fingerprint(files: string): Promise<Omit<Ask, "text">> {
  const hash = new DataView(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(files)));
  return {
    no: String(hash.getUint32(0)).padStart(10, "0"),
    party: 1 + (hash.getUint32(4) % 900),
    amount: (2000 + (hash.getUint32(8) % 20000)) / 100,
  };
}

export async function aiAnswer(request: Request): Promise<Response> {
  const body = (await request.json()) as { system?: unknown; messages?: unknown };
  const text = promptText(body);
  const found = AI_ANSWERS.find((a) => text.includes(a.marker));
  const answer = found ? found.answer({ text, ...(await fingerprint(filesOf(body.messages))) }) : OTHERWISE;
  return Response.json({
    content: [{ type: "text", text: typeof answer === "string" ? answer : JSON.stringify(answer) }],
    stop_reason: "end_turn",
    usage: { input_tokens: 0, output_tokens: 0 },
  });
}
