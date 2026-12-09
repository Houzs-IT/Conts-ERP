-- 0464_grr_units_a4712_one_guarantee: SKYLINE A-47-12 and A-47-12 (2) are one apartment under two listings with one
-- monthly guarantee (finance, 9 Dec 2026: "2 unit combine together and have a guarantee only"). As a pair in grr_units
-- (0457), the statement works the guarantee out once, on the lead (A-47-12, the first by id) over both shares; A-47-12
-- (2) pays its own share (ownerStatement.ts, from November 2026). Nothing on an empty database.
--
-- Undo: DELETE FROM pos.grr_units WHERE grr_key = 'SKYLINE-A4712';
set local search_path = pos;

do $$
declare
  stamp text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
  ids text[] := array['hp-unit-69e602e5d1f1ac31ef841ded', 'hp-unit-6a9e6a2bbc31a704516e8906'];
  i int;
begin
  if (select count(*) from units where id = any(ids)) < 2 then
    raise notice '0464: A-47-12 and A-47-12 (2) are not here: nothing to do';
    return;
  end if;
  for i in 1 .. 2 loop
    insert into grr_units (unit_id, grr_key, year_starts_on, note, created_at)
      values (ids[i], 'SKYLINE-A4712', null, 'One monthly guarantee for A-47-12 and A-47-12 (2) (0464)', stamp)
      on conflict (unit_id) do nothing;
    if not exists (select 1 from grr_units where unit_id = ids[i] and grr_key = 'SKYLINE-A4712') then
      raise exception '0464: grr_units % is there already under another key', ids[i];
    end if;
  end loop;
  raise notice '0464: A-47-12 and A-47-12 (2) share one guarantee';
end $$;
