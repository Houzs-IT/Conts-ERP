import type { Env } from "../types";
import { uplineUserIds } from "./orgScope";
import { usersHoldingPermission } from "./permissionHolders";
import { postPersonalNotice } from "./personalNotice";

const SO_SOURCE = "so_amendment";
const PO_SOURCE = "po_amendment";

type Ids = Array<number | null | undefined>;

const cleanIds = (ids: Ids): number[] =>
  Array.from(
    new Set(ids.map((v) => Number(v)).filter((n) => Number.isFinite(n) && n > 0)),
  );

const UPLINE_TOP_LEVELS_EXCLUDED = 2;

async function withUpline(env: Env, seeds: number[]): Promise<number[]> {
  const out = new Set<number>();
  for (const id of seeds) {
    const chain = await uplineUserIds(env, id);
    const keepTo = Math.max(1, chain.length - UPLINE_TOP_LEVELS_EXCLUDED);
    for (const up of chain.slice(0, keepTo)) out.add(up);
  }
  return [...out];
}

function shortReason(reason: string | null | undefined): string {
  const r = (reason ?? "").replace(/\s+/g, " ").trim();
  if (!r) return "";
  return r.length > 200 ? `${r.slice(0, 199)}…` : r;
}

export type SoAmendmentLane = "LINES" | "DELIVERY" | "PRICE";

const LANE_NOTICE_LABEL: Record<SoAmendmentLane, string> = {
  LINES: "product lines",
  DELIVERY: "delivery / customer info",
  PRICE: "price",
};

/** Permission key that signs each lane. MUST stay identical to the gate's own
 *  table (scm/shared/amendment-lane.ts LANE_APPROVE_KEY) — a drift here would
 *  notify a desk that cannot sign. Held as a literal rather than imported so a
 *  Houzs-side service does not pull in the SCM bundle; amendmentNotify.test.ts
 *  asserts the two tables agree. */
const LANE_APPROVE_PERM: Record<SoAmendmentLane, string> = {
  LINES: "scm.amendment.approve_lines",
  DELIVERY: "scm.amendment.approve_delivery",
  PRICE: "scm.amendment.approve_price",
};

export async function notifySoAmendmentRaised(
  env: Env,
  opts: {
    amendmentNo: string;
    soDocNo: string;
    lane: SoAmendmentLane | null;
    companyId?: number | string | null;
    reason?: string | null;
    requesterName?: string | null;
    salespersonUserId?: number | null;
    requesterUserId?: number | null;
  },
): Promise<void> {
  try {
    const laneLabel = opts.lane ? LANE_NOTICE_LABEL[opts.lane] : "amendment";
    const by = (opts.requesterName ?? "").trim();
    const raisedBy = by ? ` by ${by}` : "";
    const reason = shortReason(opts.reason);
    const tail = reason ? ` Reason: ${reason}` : "";
    const requester = Number(opts.requesterUserId) || 0;

    const approvePerm = opts.lane
      ? LANE_APPROVE_PERM[opts.lane]
      : "scm.amendment.approve_so";
    const approvers = await usersHoldingPermission(env, approvePerm, {
      companyId: opts.companyId ?? null,
    });
    const approverAudience = cleanIds(await withUpline(env, approvers)).filter(
      (id) => id !== requester,
    );
    if (approverAudience.length > 0) {
      await postPersonalNotice(env, {
        userIds: approverAudience,
        category: "GENERAL",
        title: `VO ${opts.amendmentNo} needs approval`,
        body:
          `VO ${opts.amendmentNo} on Sales Order ${opts.soDocNo} was raised${raisedBy} ` +
          `and is waiting for ${laneLabel} approval.${tail}`,
        source: SO_SOURCE,
      });
    }

    const salesAudience = cleanIds([opts.salespersonUserId]).filter(
      (id) => id !== requester && !approverAudience.includes(id),
    );
    if (salesAudience.length > 0) {
      await postPersonalNotice(env, {
        userIds: salesAudience,
        category: "GENERAL",
        title: `VO ${opts.amendmentNo} raised on your Sales Order`,
        body:
          `VO ${opts.amendmentNo} was raised${raisedBy} on Sales Order ${opts.soDocNo} ` +
          `(${laneLabel}) and is waiting for approval.${tail}`,
        source: SO_SOURCE,
      });
    }
  } catch (e) {
    console.error("[amendment-notify] SO raised notify failed:", (e as Error).message);
  }
}

export async function notifySoAmendmentHandedOver(
  env: Env,
  opts: {
    amendmentNo: string;
    soDocNo: string;
    fromLane: SoAmendmentLane;
    toLane: SoAmendmentLane;
    companyId: number | string | null;
    note: string;
    actorName: string | null;
    actorUserId: number | null;
    requesterUserId: number | null;
    byAdmin: boolean;
  },
): Promise<void> {
  try {
    const actor = Number(opts.actorUserId) || 0;
    const by = (opts.actorName ?? "").trim();
    const role = opts.byAdmin ? "admin" : `${LANE_NOTICE_LABEL[opts.fromLane]} approver`;
    const passedBy = by ? `${by} (${role})` : `The ${role}`;
    const why = opts.byAdmin ? "" : " as not theirs to approve";
    const note = shortReason(opts.note);

    const approvers = await usersHoldingPermission(env, LANE_APPROVE_PERM[opts.toLane], {
      companyId: opts.companyId,
    });
    const approverAudience = cleanIds(await withUpline(env, approvers)).filter((id) => id !== actor);
    if (approverAudience.length > 0) {
      await postPersonalNotice(env, {
        userIds: approverAudience,
        category: "GENERAL",
        title: `VO ${opts.amendmentNo} needs approval`,
        body:
          `${passedBy} passed VO ${opts.amendmentNo} on Sales Order ${opts.soDocNo} to you` +
          `${why}: ${note} It is now waiting for ${LANE_NOTICE_LABEL[opts.toLane]} approval.`,
        source: SO_SOURCE,
      });
    }

    const requesterAudience = cleanIds([opts.requesterUserId]).filter(
      (id) => id !== actor && !approverAudience.includes(id),
    );
    if (requesterAudience.length > 0) {
      await postPersonalNotice(env, {
        userIds: requesterAudience,
        category: "GENERAL",
        title: `VO ${opts.amendmentNo} was passed to another approver`,
        body:
          `${passedBy} passed VO ${opts.amendmentNo} on Sales Order ${opts.soDocNo} to the ` +
          `${LANE_NOTICE_LABEL[opts.toLane]} approver: ${note} It is still waiting for approval.`,
        source: SO_SOURCE,
      });
    }
  } catch (e) {
    console.error("[amendment-notify] SO handover notify failed:", (e as Error).message);
  }
}

export async function notifySoAmendmentResolved(
  env: Env,
  opts: {
    amendmentNo: string;
    soDocNo: string;
    outcome: "approved" | "rejected";
    reason?: string | null;
    actorName?: string | null;
    requesterUserId?: number | null;
    salespersonUserId?: number | null;
    actorUserId?: number | null;
  },
): Promise<void> {
  try {
    const actor = Number(opts.actorUserId) || 0;
    const audience = cleanIds([opts.requesterUserId, opts.salespersonUserId]).filter(
      (id) => id !== actor,
    );
    if (audience.length === 0) return;

    const byWhom = (opts.actorName ?? "").trim();
    const by = byWhom ? ` by ${byWhom}` : "";
    const reason = shortReason(opts.reason);
    await postPersonalNotice(env, {
      userIds: audience,
      category: opts.outcome === "approved" ? "GENERAL" : "WARNING",
      title:
        opts.outcome === "approved"
          ? `VO ${opts.amendmentNo} approved`
          : `VO ${opts.amendmentNo} rejected`,
      body:
        opts.outcome === "approved"
          ? `VO ${opts.amendmentNo} was approved${by}. Sales Order ${opts.soDocNo} has been revised.`
          : `VO ${opts.amendmentNo} on Sales Order ${opts.soDocNo} was rejected${by}.` +
            (reason ? ` Reason: ${reason}` : ""),
      source: SO_SOURCE,
    });
  } catch (e) {
    console.error("[amendment-notify] SO resolved notify failed:", (e as Error).message);
  }
}

export async function notifyPoAmendmentRaised(
  env: Env,
  opts: {
    amendmentNo: string;
    poNumber: string;
    companyId?: number | string | null;
    reason?: string | null;
    requesterName?: string | null;
    requesterUserId?: number | null;
    sourceSoAmendmentNo?: string | null;
  },
): Promise<void> {
  try {
    const requester = Number(opts.requesterUserId) || 0;
    const approvers = await usersHoldingPermission(env, "scm.po_amendment.approve", {
      companyId: opts.companyId ?? null,
    });
    const audience = cleanIds(await withUpline(env, approvers)).filter(
      (id) => id !== requester,
    );
    if (audience.length === 0) return;

    const src = (opts.sourceSoAmendmentNo ?? "").trim();
    const by = (opts.requesterName ?? "").trim();
    const reason = shortReason(opts.reason);
    await postPersonalNotice(env, {
      userIds: audience,
      category: "GENERAL",
      title: `PO amendment ${opts.amendmentNo} needs confirmation`,
      body: src
        ? `Approved SO amendment ${src} raised amendment ${opts.amendmentNo} on Purchase Order ` +
          `${opts.poNumber}. Confirming it applies the revised Sales Order to this PO.`
        : `VO ${opts.amendmentNo} on Purchase Order ${opts.poNumber} was raised` +
          `${by ? ` by ${by}` : ""} and is waiting for your confirmation.` +
          (reason ? ` Reason: ${reason}` : ""),
      source: PO_SOURCE,
    });
  } catch (e) {
    console.error("[amendment-notify] PO raised notify failed:", (e as Error).message);
  }
}

export async function notifyPoAmendmentResolved(
  env: Env,
  opts: {
    amendmentNo: string;
    poNumber: string;
    outcome: "approved" | "rejected";
    reason?: string | null;
    actorName?: string | null;
    requesterUserId?: number | null;
    actorUserId?: number | null;
  },
): Promise<void> {
  try {
    const actor = Number(opts.actorUserId) || 0;
    const audience = cleanIds([opts.requesterUserId]).filter((id) => id !== actor);
    if (audience.length === 0) return;

    const byWhom = (opts.actorName ?? "").trim();
    const by = byWhom ? ` by ${byWhom}` : "";
    const reason = shortReason(opts.reason);
    await postPersonalNotice(env, {
      userIds: audience,
      category: opts.outcome === "approved" ? "GENERAL" : "WARNING",
      title:
        opts.outcome === "approved"
          ? `PO amendment ${opts.amendmentNo} approved`
          : `PO amendment ${opts.amendmentNo} rejected`,
      body:
        opts.outcome === "approved"
          ? `VO ${opts.amendmentNo} was approved${by}. Purchase Order ${opts.poNumber} has been revised.`
          : `VO ${opts.amendmentNo} on Purchase Order ${opts.poNumber} was rejected${by}.` +
            (reason ? ` Reason: ${reason}` : ""),
      source: PO_SOURCE,
    });
  } catch (e) {
    console.error("[amendment-notify] PO resolved notify failed:", (e as Error).message);
  }
}
