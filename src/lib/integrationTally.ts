/** The counts at the top of System > Integrations (walk W8-27). A connection whose messages failed in the last 7 days
 *  needs attention even when its key is not set; "All healthy" is said only when something is connected and nothing
 *  needs attention, never over a page where nothing is connected. Each connection is counted once in the total. */
export type TallyState = 'connected' | 'degraded' | 'expired' | 'failed' | 'manual' | 'not_connected';
export interface TallyRow { state: TallyState; lastError: string | null }
/** The Channex panel above the cards counts as one more connection; null until it has answered (or is hidden). */
export type ChannexTally = 'connected' | 'not_connected' | 'attention' | null;

export interface Tally { connected: number; notConnected: number; problems: number; total: number; attentionHint: string }

export function integrationTally(rows: readonly TallyRow[], channex: ChannexTally): Tally {
  const needsAttention = (r: TallyRow) =>
    r.state === 'expired' || r.state === 'degraded' || r.state === 'failed' || (r.state === 'not_connected' && !!r.lastError);
  const connected = rows.filter(r => r.state === 'connected' || r.state === 'degraded').length + (channex === 'connected' || channex === 'attention' ? 1 : 0);
  const notConnected = rows.filter(r => r.state === 'not_connected' && !needsAttention(r)).length + (channex === 'not_connected' ? 1 : 0);
  const problems = rows.filter(needsAttention).length + (channex === 'attention' ? 1 : 0);
  const total = rows.filter(r => r.state !== 'manual').length + (channex ? 1 : 0);
  const attentionHint = problems ? 'See the cards below' : connected ? 'All healthy' : 'Nothing connected yet';
  return { connected, notConnected, problems, total, attentionHint };
}
