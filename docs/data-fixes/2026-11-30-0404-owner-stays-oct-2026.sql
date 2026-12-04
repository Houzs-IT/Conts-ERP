-- APPLIED to production on 30 Nov 2026 as migration 0404 (migrate-production.yml, --only=0404). Kept here, not in
-- migrations-pg: it is a one-off fix of four production reservations; public.pos_migrations keeps its row. Checked after:
-- all four read channel owner_stay.

-- 0404_owner_stays_oct_2026: one-off data fix of four production reservations, chew 30 Nov 2026 ("业主自己住不能当income";
-- "可以"). HostPlatform sent the owners' own stays as direct bookings, so October counted them as income:
--   hp-res-9B6WWSI1B  SKYLINE C-15-13  12-14 Oct  "Mr Jeremy (owner)"   RM 438
--   hp-res-V9Y925Z7T  SKYLINE D-45-12  23-25 Oct  "Jack Seng (owner)"   RM 100
--   hp-res-N7UV8TO21  ASTRUM  S-34-11  26-27 Oct  "Ms Nicole (Owner)"   RM 65
--   hp-res-T83OWJ3VV  SKYLINE D-33-12   4-8 Oct   "Mr Hoo" (the owner, HOO YONG ZHENG; the owner workbook has no income
--                                                  for these nights, only the cleaning)               RM 1,095
-- They become owner stays (channel owner_stay), which no income, statement or count takes. October is locked for
-- C-15-13, S-34-11 and D-33-12: the lock keeps October as it was, and the owner report's late update (ownerLocks.ts
-- syncLate) puts the difference on the next open month, as it does for any reservation changed after a lock.
-- The HostPlatform sync keeps a reservation's channel (importReservations, source 'api'), so it stays; a new booking
-- marked "(owner)" comes in as an owner stay (#hostplatformImport ownerMarked). On an empty database nothing changes.
-- REVERSAL: update pos.reservations set channel = 'direct' where id in (the four) and channel = 'owner_stay';
set local search_path = pos;
set local lock_timeout = '5s';

update reservations
   set channel = 'owner_stay', updated_at = to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
 where channel = 'direct'
   and (id, external_ref) in (values ('hp-res-9B6WWSI1B', '9B6WWSI1B'), ('hp-res-V9Y925Z7T', 'V9Y925Z7T'),
                                     ('hp-res-N7UV8TO21', 'N7UV8TO21'), ('hp-res-T83OWJ3VV', 'T83OWJ3VV'));
