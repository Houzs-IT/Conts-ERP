/** An owner's own nights in their unit (reservations.channel 'owner_stay', src/lib/cleanPayer.ts OWNER_STAY), as the
 *  cleaning and cost queries read them. From 28 Dec 2026 a checkout after one gets its cleaning job by itself, as any
 *  other (chew agreed, 22 Dec 2026). SQL only, no imports, so any query may use it. */

/** Who is staying, by name: the guest `g`, else "Owner stay" on the owner's own nights. */
export const STAY_NAME_SQL = (r: string, g: string) => `COALESCE(NULLIF(${g}.full_name, ''), CASE WHEN ${r}.channel = 'owner_stay' THEN 'Owner stay' ELSE 'Guest' END)`;

/** The channel of the stay a cleaning job follows; null for a job added by hand. */
export const STAY_CHANNEL_SQL = (t: string) => `(SELECT sr.channel FROM reservations sr WHERE sr.id = ${t}.reservation_id)`;

/** Whether the cost `e` was charged by the clean after the owner's own stay. */
export const OWN_STAY_COST_SQL = (e: string) => `EXISTS (SELECT 1 FROM tasks st JOIN reservations sr ON sr.id = st.reservation_id WHERE st.id = ${e}.task_id AND sr.channel = 'owner_stay')`;

/** Whether the cost `e` is only the record of that clean, off the owner statement ("我要有记录，只是不算owner", chew,
 *  8 Dec 2026). Cleaning sells that clean to the owner ("如果业主自己住我是会和他们收cleaning 费的", 22 Dec 2026), paid
 *  directly or by O2, so it is no cost of the unit to Rental either: the Unit P&L and the unit's own figures leave it out
 *  (chew agreed the same day), as the ledger's Rental P&L does (engine/backend/src/acc/cleaning-charge.ts). One already
 *  charged to the owner stays as its statement has it. */
export const OWN_STAY_RECORD_SQL = (e: string) => `(${e}.charge_to = 'the_conts' AND ${OWN_STAY_COST_SQL(e)})`;
