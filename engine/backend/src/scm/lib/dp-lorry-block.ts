export const DP_LORRY_BLOCK_PREFIX = 'DP lorry service';

export function dpLorryBlockReason(dpNo: string): string {
  return `${DP_LORRY_BLOCK_PREFIX} — ${dpNo}`;
}

export function isDpLorryBlock(reason: string | null | undefined): boolean {
  return (reason ?? '').startsWith(`${DP_LORRY_BLOCK_PREFIX} `);
}
