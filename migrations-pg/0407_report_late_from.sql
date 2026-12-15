-- REVERSAL: delete from pos.settings where key = 'report.lateFrom';
-- October 2026 was paid to owners from the owner workbook on 9 Nov 2026 (73 "PS OCT26" transfers), before the system's
-- October was checked and locked (13 Nov). A late change to it must not go to November, where it would charge or pay
-- again what the workbook settled (chew, 30 Nov 2026: "对，不要调整到11月"). report.lateFrom is the first month whose late
-- changes go on to a later month (functions/_lib/stageLocks.ts carriesLate); before it a change is made on the month
-- itself by unlocking. The late update then withdraws what October had posted to November. Only where October 2026 was
-- locked by 13 Nov 2026 (production): an empty database (CI, staging) keeps every month carrying its late changes.
set local search_path = pos;
set local lock_timeout = '5s';

insert into settings (key, value, updated_at)
select 'report.lateFrom', '2026-11', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
 where exists (select 1 from owner_report_locks where month = '2026-10' and locked_at < '2026-11-14')
on conflict (key) do update set value = excluded.value, updated_at = excluded.updated_at;
