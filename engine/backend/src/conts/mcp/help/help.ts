// Conts only (Dream Crafter AI Connector help, owner 13 Dec 2026): how_to, where_is, explain_screen and show_me for the
// ENGINE's own screens, in the shape Property OS's connector answers them (functions/_lib/mcpHowto.ts, mcpScreens.ts,
// mcpShowMe.ts): steps with the exact button names and a link per step, the sidebar path, canDo per action, and the
// write action (or quick-action tool) that does the same through the connector. Pure: `may` says whether the person
// may run a catalog action (their gates and the switches), `link` builds the Property OS address.
import { ENGINE_SCREENS, type EngineScreen } from "./screens";

export interface Guide {
  id: string;
  title: string;
  keywords: string[];
  steps: { screen: string; text: string; press?: string }[];
  /** Quick-action tool or catalog action that does it through the connector. */
  via?: { tool?: string; actionId: string };
}

export const GUIDES: readonly Guide[] = [
  {
    id: "service-case-note", title: "Add a note to a service case", keywords: ["note", "service case", "case log", "comment", "update customer"],
    steps: [
      { screen: "/assr", text: "Open Service cases and find the case by its number or the customer's name." },
      { screen: "/assr", text: "Open the case, go to its log and press Add note.", press: "Add note" },
      { screen: "/assr", text: "Pick who the note is for (customer notes show on the customer's tracking page), write it and save." },
    ],
    via: { tool: "add_service_case_note", actionId: "assr_id_notes_post" },
  },
  {
    id: "service-case-stage", title: "Move a service case to its next stage", keywords: ["stage", "service case", "complete case", "close case", "progress case"],
    steps: [
      { screen: "/assr", text: "Open the case from Service cases." },
      { screen: "/assr", text: "Press the next stage's button at the top of the case and add a note if needed.", press: "Move stage" },
      { screen: "/assr", text: "Completing a case emails the customer a satisfaction survey: check the customer's email first." },
    ],
    via: { tool: "move_service_case", actionId: "assr_id_transition_post" },
  },
  {
    id: "project-stage", title: "Start or complete a renovation project stage", keywords: ["stage", "project", "renovation", "start stage", "complete stage", "progress"],
    steps: [
      { screen: "/renovation/projects", text: "Open the project from Projects." },
      { screen: "/renovation/projects", text: "In the stages strip, press Start on the stage that begins, or Complete when it is done.", press: "Complete stage" },
      { screen: "/renovation/projects", text: "A stage with blockers (open tasks, missing checks) cannot complete: the page lists them." },
    ],
    via: { tool: "complete_project_stage", actionId: "renovation_id_stages_key_complete_post" },
  },
  {
    id: "project-defect", title: "Report and close a defect on a renovation project", keywords: ["defect", "snag", "touch up", "rectification", "close defect"],
    steps: [
      { screen: "/renovation/defects", text: "Open Defects, or the project's own Defects tab." },
      { screen: "/renovation/defects", text: "Press Add defect, describe what is wrong and where.", press: "Add defect" },
      { screen: "/renovation/defects", text: "When it is fixed, press Close on the defect.", press: "Close" },
    ],
    via: { tool: "add_project_defect", actionId: "renovation_id_snags_post" },
  },
  {
    id: "project-hold", title: "Put a renovation project on hold", keywords: ["hold", "on hold", "pause project", "in defect"],
    steps: [
      { screen: "/renovation/projects", text: "Open the project." },
      { screen: "/renovation/projects", text: "Press On hold, choose On hold or In defect and write why.", press: "On hold" },
      { screen: "/renovation/projects", text: "Press Clear hold when work resumes.", press: "Clear hold" },
    ],
    via: { tool: "set_project_hold", actionId: "renovation_id_hold_post" },
  },
  {
    id: "sales-order-hold", title: "Put a sales order on hold", keywords: ["hold", "sales order", "so", "stop order"],
    steps: [
      { screen: "/scm/sales-orders", text: "Open Sales orders and the order by its number (SO-...)." },
      { screen: "/scm/sales-orders", text: "Press Hold, write the reason and save. Press it again to release.", press: "Hold" },
    ],
    via: { tool: "hold_sales_order", actionId: "scm_mfg_sales_orders_docno_hold_patch" },
  },
  {
    id: "purchase-order-from-so", title: "Raise a purchase order for a sales order", keywords: ["purchase order", "po", "order from supplier", "from sales order", "buy"],
    steps: [
      { screen: "/scm/mrp", text: "Open MRP to see what the sales orders need against stock and open orders." },
      { screen: "/scm/purchase-orders", text: "Open Purchase orders and press New, or From sales order to pick the lines.", press: "From sales order" },
      { screen: "/scm/purchase-orders", text: "Check supplier, prices and expected date, save, then Send to supplier." },
    ],
  },
  {
    id: "goods-received", title: "Receive goods from a supplier (GRN)", keywords: ["grn", "goods received", "receive", "delivery from supplier"],
    steps: [
      { screen: "/scm/grns", text: "Open Goods receipt and press From purchase order.", press: "From purchase order" },
      { screen: "/scm/grns", text: "Enter the quantities that arrived, attach the delivery note photo and save." },
      { screen: "/scm/grns", text: "Post the GRN to put the goods into stock (posting is high risk: it moves stock and payables)." },
    ],
  },
  {
    id: "delivery-order-status", title: "Update a delivery order's status", keywords: ["delivery order", "do", "dispatched", "delivered", "status"],
    steps: [
      { screen: "/scm/delivery-orders", text: "Open Delivery orders and the delivery order." },
      { screen: "/scm/delivery-orders", text: "Press the status button for the next step. Signing (proof of delivery) is done on the page with the customer's signature." },
    ],
    via: { tool: "set_delivery_order_status", actionId: "scm_delivery_orders_mfg_id_status_patch" },
  },
];

export type HelpDeps = {
  /** Property OS address that shows an engine screen. */
  link: (enginePath: string) => string;
  /** Whether the person may run this catalog action through the connector now: null when the action is unknown. */
  may: (actionId: string) => { canDo: boolean; why?: string } | null;
};

const normText = (s: string) => s.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();

/** Word-overlap score of a question against a title and keywords. */
export function scoreText(q: string, title: string, keywords: readonly string[]): number {
  const words = normText(q).split(" ").filter((w) => w.length >= 2);
  if (!words.length) return 0;
  const hay = normText(`${title} ${keywords.join(" ")}`);
  let score = 0;
  for (const w of words) if (hay.includes(w)) score += w.length >= 4 ? 2 : 1;
  for (const k of keywords) if (normText(q).includes(normText(k)) && k.length >= 3) score += 3;
  return score;
}

const screenOf = (engine: string): EngineScreen | undefined => ENGINE_SCREENS.find((s) => s.engine === engine);

function actionsOut(s: EngineScreen, d: HelpDeps) {
  return s.actions.map((a) => {
    const m = a.actionId ? d.may(a.actionId) : null;
    return { label: a.label, does: a.does, ...(a.tool ? { aiTool: a.tool } : {}), ...(a.actionId ? { actionId: a.actionId } : {}), ...(m ? { canDoThroughAi: m.canDo, ...(m.why ? { why: m.why } : {}) } : {}) };
  });
}

function screenOut(s: EngineScreen, d: HelpDeps) {
  return { title: s.title, sidebar: s.sidebar, purpose: s.purpose, link: d.link(s.engine), screen: s.engine, changesModule: s.module, actions: actionsOut(s, d) };
}

/** how_to {question | topic}: the best guides, steps with links, and the AI action that does it. */
export function howTo(args: { question?: unknown; topic?: unknown }, d: HelpDeps): Record<string, unknown> {
  const topic = typeof args.topic === "string" ? args.topic.trim() : "";
  const q = typeof args.question === "string" ? args.question.trim().slice(0, 300) : "";
  const pick = topic ? GUIDES.filter((g) => g.id === topic) : GUIDES.map((g) => ({ g, s: scoreText(q, g.title, g.keywords) })).filter((x) => x.s > 1).sort((a, b) => b.s - a.s).slice(0, 3).map((x) => x.g);
  if (!pick.length) {
    return { matched: false, message: `No step-by-step guide matches "${topic || q}".`, guides: GUIDES.map((g) => ({ id: g.id, title: g.title })), tip: "Try where_is {thing} for the screen, or explain_screen for a screen you are on." };
  }
  return {
    matched: true,
    guides: pick.map((g) => ({
      id: g.id,
      title: g.title,
      steps: g.steps.map((st, i) => ({ step: i + 1, text: st.text, ...(st.press ? { press: st.press } : {}), screen: screenOf(st.screen)?.title ?? st.screen, link: d.link(st.screen) })),
      ...(g.via ? { throughTheAi: { ...g.via, ...(d.may(g.via.actionId) ?? {}) } } : {}),
    })),
    showMe: "show_me {guide_id, step} gives the screen and the button to press.",
  };
}

/** where_is {thing}: the screens that hold it, best first. */
export function whereIs(args: { thing?: unknown }, d: HelpDeps): Record<string, unknown> {
  const thing = typeof args.thing === "string" ? args.thing.trim().slice(0, 200) : "";
  if (!thing) return { matched: false, tip: "Say what you are looking for, e.g. 'purchase orders' or 'add a defect'." };
  const ranked = ENGINE_SCREENS.map((s) => ({ s, score: scoreText(thing, `${s.title} ${s.actions.map((a) => a.label).join(" ")}`, s.keywords) })).filter((x) => x.score > 1).sort((a, b) => b.score - a.score).slice(0, 3);
  if (!ranked.length) return { matched: false, noMatch: `I could not find "${thing}" among Dream Crafter ERP's screens.`, tip: "Try another word, or list_modules." };
  return { matched: true, places: ranked.map((x) => screenOut(x.s, d)) };
}

/** The screen for an engine path, a Property OS menu path, or a URL carrying ?engine=. */
export function screenForPath(raw: string): EngineScreen | null {
  let p = raw.trim();
  if (!p) return null;
  try {
    const u = new URL(p, "https://x.invalid");
    p = u.searchParams.get("engine") ?? u.pathname;
    p = p.split("?")[0];
  } catch {
    return null;
  }
  p = p.replace(/\/+$/, "") || "/";
  const byMenu = ENGINE_SCREENS.find((s) => s.menu === p);
  if (byMenu) return byMenu;
  const hits = ENGINE_SCREENS.filter((s) => p === s.engine || p.startsWith(`${s.engine}/`)).sort((a, b) => b.engine.length - a.engine.length);
  return hits[0] ?? null;
}

/** explain_screen {path?, visible_text?}. */
export function explainScreen(args: { path?: unknown; visible_text?: unknown }, d: HelpDeps): Record<string, unknown> {
  const path = typeof args.path === "string" ? args.path : "";
  const hit = path ? screenForPath(path) : null;
  if (hit) return { matched: true, identifiedBy: "path", screen: screenOut(hit, d) };
  const visible = Array.isArray(args.visible_text) ? args.visible_text.filter((x): x is string => typeof x === "string").slice(0, 80) : [];
  const seen = new Set(visible.map(normText).filter((x) => x.length >= 2));
  const ranked = ENGINE_SCREENS.map((s) => {
    let score = seen.has(normText(s.title)) ? 4 : 0;
    for (const a of s.actions) if (seen.has(normText(a.label))) score += 2;
    for (const k of s.keywords) if ([...seen].some((v) => v.includes(normText(k)))) score += 1;
    return { s, score };
  }).filter((x) => x.score > 0).sort((a, b) => b.score - a.score);
  if (!ranked.length) return { matched: false, noMatch: "I could not tell which screen this is. Read the address bar (the part after the domain, or the engine= value) or more of the labels." };
  return { matched: true, identifiedBy: "visible labels", confidence: ranked[0].score >= 4 ? "high" : "medium", screen: screenOut(ranked[0].s, d), ...(ranked.length > 1 ? { alternatives: ranked.slice(1, 3).map((x) => ({ title: x.s.title, screen: x.s.engine })) } : {}) };
}

/** show_me {guide_id, step} | {path, label}: the engine screens have no captured screenshots, so it answers the page,
 *  the button to press and the link (as Property OS's show_me does for supply chain screens). */
export function showMe(args: { guide_id?: unknown; step?: unknown; path?: unknown; label?: unknown }, d: HelpDeps): Record<string, unknown> {
  const noPicture = "No screenshot is captured for Dream Crafter ERP's screens yet: open the link; the button is named below.";
  if (typeof args.guide_id === "string" && args.guide_id) {
    const g = GUIDES.find((x) => x.id === args.guide_id);
    if (!g) return { matched: false, message: `No guide "${args.guide_id}". Use how_to to find the guide id.` };
    const n = Math.min(Math.max(Number(args.step) || 1, 1), g.steps.length);
    const st = g.steps[n - 1];
    return { matched: true, guide: g.title, step: n, text: st.text, ...(st.press ? { press: st.press } : {}), screen: screenOf(st.screen)?.title ?? st.screen, link: d.link(st.screen), note: noPicture };
  }
  const s = typeof args.path === "string" ? screenForPath(args.path) : null;
  const label = typeof args.label === "string" ? args.label.trim() : "";
  const scr = s ?? (label ? ENGINE_SCREENS.find((x) => x.actions.some((a) => normText(a.label) === normText(label))) ?? null : null);
  if (!scr) return { matched: false, message: "Say which screen (path) or button (label), or a guide_id from how_to." };
  const a = label ? scr.actions.find((x) => normText(x.label) === normText(label)) : undefined;
  return { matched: true, screen: scr.title, sidebar: scr.sidebar, link: d.link(scr.engine), ...(a ? { press: a.label, does: a.does } : {}), note: noPicture };
}

const RO = { readOnlyHint: true, destructiveHint: false, openWorldHint: false };
export const HELP_TOOLS = [
  {
    name: "how_to", title: "How do I... in Dream Crafter ERP",
    description: "Step-by-step help for a task in Dream Crafter ERP's screens (service cases, renovation projects, sales and purchase orders, goods received, delivery orders): each step with the exact button and a link, and the AI action that does it when there is one. Pass question, or topic (a guide id).",
    inputSchema: { type: "object", properties: { question: { type: "string" }, topic: { type: "string", description: "A guide id from an earlier answer" } }, additionalProperties: false },
    annotations: RO,
  },
  {
    name: "where_is", title: "Where do I open... in Dream Crafter ERP",
    description: "Where something is in Dream Crafter ERP: the sidebar path in Property OS, the link, what the screen is for and its main buttons (with whether the person can do each through the AI).",
    inputSchema: { type: "object", properties: { thing: { type: "string" } }, required: ["thing"], additionalProperties: false },
    annotations: RO,
  },
  {
    name: "explain_screen", title: "Explain this Dream Crafter ERP screen",
    description: "Which Dream Crafter ERP screen this is and what its buttons do. Give the path or URL (the engine= value works too) and/or labels read off a screenshot (visible_text).",
    inputSchema: { type: "object", properties: { path: { type: "string" }, visible_text: { type: "array", items: { type: "string" } } }, additionalProperties: false },
    annotations: RO,
  },
  {
    name: "show_me", title: "Show me where to press",
    description: "The screen and the button to press for a how_to step (guide_id + step) or a screen button (path + label), with the link. Dream Crafter ERP's screens have no captured screenshots yet; the answer says so.",
    inputSchema: { type: "object", properties: { guide_id: { type: "string" }, step: { type: "integer", minimum: 1 }, path: { type: "string" }, label: { type: "string" } }, additionalProperties: false },
    annotations: RO,
  },
];
export const HELP_TOOL_NAMES = HELP_TOOLS.map((t) => t.name);
