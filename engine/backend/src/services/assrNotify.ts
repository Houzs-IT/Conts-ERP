import type { Env } from "../types";
import { uplineUserIds } from "./orgScope";
import { postPersonalNotice } from "./personalNotice";
import { fmtDateTime } from "../scm/shared/format";

async function resolveUserIdsByName(env: Env, name: string): Promise<number[]> {
  const n = name.trim().toLowerCase();
  if (!n) return [];
  const rows = await env.DB.prepare(
    `SELECT id FROM users WHERE LOWER(TRIM(name)) = ?`,
  )
    .bind(n)
    .all<{ id: number }>();
  return (rows.results ?? [])
    .map((r) => Number(r.id))
    .filter((id) => Number.isFinite(id) && id > 0);
}

async function resolveUserNamesByIds(env: Env, ids: number[]): Promise<string[]> {
  const clean = [...new Set(ids.filter((n) => Number.isFinite(n) && n > 0))];
  if (clean.length === 0) return [];
  const rows = await env.DB.prepare(
    `SELECT id, name FROM users WHERE id IN (${clean.map(() => "?").join(",")})`,
  )
    .bind(...clean)
    .all<{ id: number; name: string | null }>();
  const byId = new Map<number, string>();
  for (const r of rows.results ?? []) {
    const nm = (r.name ?? "").trim();
    if (nm) byId.set(Number(r.id), nm);
  }
  return clean.map((id) => byId.get(id)).filter((s): s is string => !!s);
}

const fmtMytDateTime = fmtDateTime;

export async function notifyServiceCaseResponsible(
  env: Env,
  opts: {
    reason: "created" | "reassigned";
    assrNo: string | null;
    customerName: string | null;
    userIds?: Array<number | null | undefined>;
    agentNames?: Array<string | null | undefined>;
  },
): Promise<void> {
  try {
    const primary = new Set<number>();
    for (const v of opts.userIds ?? []) {
      const n = Number(v);
      if (Number.isFinite(n) && n > 0) primary.add(n);
    }
    for (const name of opts.agentNames ?? []) {
      if (!name) continue;
      for (const id of await resolveUserIdsByName(env, name)) primary.add(id);
    }
    if (primary.size === 0) return;

    const targets = new Set<number>();
    for (const id of primary) {
      for (const up of await uplineUserIds(env, id)) targets.add(up);
    }
    if (targets.size === 0) return;

    const assr = (opts.assrNo ?? "").trim() || "(new)";
    const customer = (opts.customerName ?? "").trim();
    const forWhom = customer ? ` for ${customer}` : "";
    const picLabel =
      opts.reason === "reassigned"
        ? [
            ...(opts.agentNames ?? []).map((n) => (n ?? "").trim()).filter(Boolean),
            ...(await resolveUserNamesByIds(
              env,
              (opts.userIds ?? []).map((v) => Number(v)),
            )),
          ]
            .filter((v, i, a) => a.indexOf(v) === i)
            .join(" · ")
        : "";
    const stamp = `${fmtMytDateTime(new Date())} MYT`;
    const title =
      opts.reason === "created"
        ? `New service case ${assr}`
        : picLabel
          ? `Service case ${assr} reassigned to ${picLabel}`
          : `Service case ${assr} reassigned`;
    const body =
      opts.reason === "created"
        ? `A new service case ${assr}${forWhom} has been created and assigned to your team.`
        : picLabel
          ? `Service case ${assr}${forWhom} was reassigned to ${picLabel} on ${stamp}.`
          : `Service case ${assr}${forWhom} now has a new responsible person (as of ${stamp}).`;

    await postPersonalNotice(env, {
      userIds: [...targets],
      category: "GENERAL",
      title,
      body,
      source: "service_case",
    });
  } catch (e) {
    console.error("[assr-notify] notify failed:", (e as Error).message);
  }
}
