export type GateTag =
  | { kind: "perm"; any: string[] }
  | { kind: "page"; key: string; level: string }
  | { kind: "area"; key: string; writeLevel: string }
  | { kind: "scm" };

const tags = new WeakMap<object, GateTag>();

export function tagGate<T extends object>(fn: T, tag: GateTag): T {
  tags.set(fn, tag);
  return fn;
}

export function gateTagOf(fn: unknown): GateTag | null {
  return fn && (typeof fn === "function" || typeof fn === "object") ? tags.get(fn as object) ?? null : null;
}
