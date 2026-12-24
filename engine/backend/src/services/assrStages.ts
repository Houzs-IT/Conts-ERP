export const ASSR_TERMINAL_STAGES = ["completed", "voided"] as const;

export function assrOpenStageSql(alias = ""): string {
  const p = alias ? `${alias}.` : "";
  const list = ASSR_TERMINAL_STAGES.map((s) => `'${s}'`).join(", ");
  return `(${p}stage IS NULL OR ${p}stage NOT IN (${list}))`;
}
