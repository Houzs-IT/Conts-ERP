// Conts only (Dream Crafter AI Connector, gap brief 16 Dec 2026): the one-record reads the ledger's write routes lack.
// The AI connector shows a record as it is now before it proposes a change, and reads it again at approval to refuse a
// stale one; these movements and settlement lines were only ever read inside their statement or batch. Each
// handler sits beside the writes it serves (same permission rule, same company); only the registration is here, so
// accounting.ts is left as it is. Mounted at /accounting in ../index.ts, behind the same area and ledger guards.
import { Hono } from 'hono';
import { supabaseAuth } from '../middleware/auth';
import type { Env, Variables } from '../env';
import { bankLineDetail } from './accounting-bank';
import { settlementRowDetail } from './accounting-settlement';

export const accountingRecordReads = new Hono<{ Bindings: Env; Variables: Variables }>();
// Signed in on these two reads only: a '*' here would run once more for every /accounting route.
accountingRecordReads.use('/bank/lines/:id', supabaseAuth);
accountingRecordReads.use('/settlement/rows/:id', supabaseAuth);
accountingRecordReads.get('/bank/lines/:id', bankLineDetail);
accountingRecordReads.get('/settlement/rows/:id', settlementRowDetail);
