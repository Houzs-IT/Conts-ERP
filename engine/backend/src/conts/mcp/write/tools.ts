// The write tools as MCP tools: definitions (with readOnlyHint / destructiveHint / openWorldHint on every one) and one
// dispatcher. The quick-action wrappers come from the adapter and are thin calls into propose_change.
import { cancelAction, confirmAction, entryById, listWriteActions, proposeChange, type FlowAnswer } from "./flow";
import type { WriteAdapter, WriteCaller, WritePerson, WrapperSpec } from "./types";

export const WRITE_CORE_TOOL_NAMES = ["list_write_actions", "propose_change", "confirm_action", "cancel_action"] as const;

type ToolDef = { name: string; title: string; description: string; inputSchema: Record<string, unknown>; annotations: Record<string, boolean> };

export function writeToolDefs(ad: Pick<WriteAdapter, "systemName" | "wrappers" | "catalog">): ToolDef[] {
  const sys = ad.systemName;
  const core: ToolDef[] = [
    {
      name: "list_write_actions",
      title: `What I can change in ${sys}`,
      description: `The changes this person may make in ${sys} through the AI connector, from the route catalog, filtered by their own permissions and the admin's switches. Without a module: each module with its switch and counts, and the quick-action tools. With a module: its actions (action_id, what it does, target parameters, fields, tier).`,
      inputSchema: { type: "object", properties: { module: { type: "string", description: "A module id from the list" } }, additionalProperties: false },
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    {
      name: "propose_change",
      title: `Propose a change in ${sys} (nothing changes yet)`,
      description: `Prepare ONE change for the person to approve. Checks the switches, their permission and the fields, reads the record as it is now AS THE PERSON, and answers what will change (before -> after per field), the tier and a confirmationId. It changes nothing. Show the answer to the person; only after they say yes call confirm_action.`,
      inputSchema: {
        type: "object",
        properties: {
          action_id: { type: "string", description: "From list_write_actions" },
          target: { description: "The record: its id / number for a one-parameter route, or an object naming each parameter, e.g. {\"id\": 12, \"key\": \"design\"}", type: ["string", "number", "object"] },
          changes: { type: "object", description: "The fields to send, exactly as the screen sends them. Omit for an action with no fields." },
        },
        required: ["action_id"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
    {
      name: "confirm_action",
      title: "Confirm a proposed change (makes the change)",
      description: `Makes the ONE change a propose tool prepared, after the person said yes in the chat, as the person through ${sys}'s own route (its own permission and company checks run again). Refused if the record changed since the proposal. High-risk changes need two calls: the first answers a phrase; the person types it and you call again with second_confirmation = the phrase.`,
      inputSchema: {
        type: "object",
        properties: {
          confirmationId: { type: "string" },
          second_confirmation: { type: "string", description: "High-risk changes only: the phrase the first confirm_action answered, as the person typed it" },
        },
        required: ["confirmationId"],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    },
    {
      name: "cancel_action",
      title: "Cancel a proposed change",
      description: "Drops a proposal so it can no longer be confirmed.",
      inputSchema: { type: "object", properties: { confirmationId: { type: "string" } }, required: ["confirmationId"], additionalProperties: false },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    },
  ];
  const wrappers = ad.wrappers.map((w) => wrapperDef(ad, w));
  return [...core, ...wrappers];
}

function wrapperDef(ad: Pick<WriteAdapter, "catalog">, w: WrapperSpec): ToolDef {
  const e = ad.catalog.find((x) => x.id === w.actionId);
  const properties: Record<string, unknown> = {};
  const required: string[] = [];
  for (const [k, p] of Object.entries(w.params)) {
    properties[k] = { type: p.type, description: p.description, ...(p.enum ? { enum: p.enum } : {}) };
    if (p.required) required.push(k);
  }
  const high = e?.tier === "high";
  return {
    name: w.name,
    title: `${w.title} (proposes; nothing changes yet)`,
    description: `${w.description} Proposes the change (propose_change ${w.actionId}${high ? ", high risk: two confirmations" : ""}) and answers before -> after and a confirmationId; nothing changes until confirm_action.`,
    inputSchema: { type: "object", properties, required, additionalProperties: false },
    // A proposal writes nothing; destructive marks what the confirmed change would be.
    annotations: { readOnlyHint: false, destructiveHint: high, openWorldHint: !!w.openWorld },
  };
}

/** A wrapper's arguments -> propose_change's (target from path params, changes from body keys and fixed values). */
export function wrapperArgs(w: WrapperSpec, args: Record<string, unknown>): { action_id: string; target: Record<string, unknown>; changes: Record<string, unknown> } {
  const target: Record<string, unknown> = {};
  const changes: Record<string, unknown> = { ...(w.fixed ?? {}) };
  for (const [k, p] of Object.entries(w.params)) {
    const v = args[k];
    if (v === undefined || v === null || v === "") continue;
    if (p.pathParam) target[p.pathParam] = v;
    else if (p.bodyKey) changes[p.bodyKey] = v;
  }
  return { action_id: w.actionId, target, changes };
}

export const isWriteTool = (ad: Pick<WriteAdapter, "wrappers">, name: string): boolean =>
  (WRITE_CORE_TOOL_NAMES as readonly string[]).includes(name) || ad.wrappers.some((w) => w.name === name);

/** Runs one write tool. */
export async function callWriteTool<P extends WritePerson>(ad: WriteAdapter<P>, caller: WriteCaller<P>, name: string, args: Record<string, unknown>): Promise<FlowAnswer> {
  if (name === "list_write_actions") return listWriteActions(ad, caller, args.module);
  if (name === "propose_change") return proposeChange(ad, caller, args);
  if (name === "confirm_action") return confirmAction(ad, caller, args);
  if (name === "cancel_action") return cancelAction(ad, caller, args);
  const w = ad.wrappers.find((x) => x.name === name);
  if (!w || !entryById(ad, w.actionId)) return { ok: false, status: 400, value: { refused: `Unknown tool: ${name}` }, note: "unknown tool", target: name };
  for (const [k, p] of Object.entries(w.params)) {
    if (p.required && (args[k] === undefined || args[k] === null || args[k] === "")) return { ok: false, status: 400, value: { refused: `"${k}" is required.` }, note: "missing", target: name };
    if (p.enum && args[k] !== undefined && !p.enum.includes(String(args[k]))) return { ok: false, status: 400, value: { refused: `"${k}" must be one of ${p.enum.join(", ")}.` }, note: "enum", target: name };
  }
  return proposeChange(ad, caller, wrapperArgs(w, args));
}
