-- 0431_mk2_09_15_nov_20_double_clean: take off MK2-09-15's clean of 20 November 2026, charged to the owner twice.
-- chew, 3 Dec 2026: "取消那次".
--
-- MK2-09-15 (ARTE MONT KIARA, PS GRR). HMPW8M9HBA stayed 10-20 Nov. The guest booked from 20 Nov (HMCMXA4YW9) cancelled
-- that evening, so the unit stood empty until HM99WH42ZP came on 21 Nov. One clean was needed between them. Two were
-- charged to the owner, RM 80.00 each:
--   - 20 Nov, job 9dcb8919-ab58-48a0-8288-7170b3d27285 ("Turnover after check-out", HMPW8M9HBA's). No cleaner, never
--     started. It was marked done on 22 Nov at 11:00 (LIM YEN JUN, with 36 other jobs in one go), which charged the owner
--     (expense ec34898b-df46-4b70-89f3-8cf3a4bf8ef4, "Basic clean" RM 80.00 dated 20 Nov, deducted in November).
--   - 21 Nov, job 2d6f5c15-73b4-40da-97a6-3854182ede8c ("Basic clean", Jasim, done 21 Nov). This is the clean that was done.
-- The 20 Nov job and its charge go, the way the app's Cancel takes a job away (functions/_lib/cleanCancel.ts):
--   - the job is deleted;
--   - the audit log keeps 'task.cancel', with what the job was;
--   - the stay gets 'cleaning.cancel', so no new turnover is planned for it.
-- The app's Cancel refuses a finished job with money on it, hence this fix. The audit row's before_state keeps both rows
-- whole, for the reversal.
--
-- Effect on MK2-09-15's November:
--   - cleaning RM 560.00 -> RM 480.00 (6 cleans); deductions RM 1,312.88 -> RM 1,232.88;
--   - net income RM 2,256.17 -> RM 2,336.17;
--   - the owner still gets the RM 2,200.00 minimum (80% is RM 1,868.94);
--   - the company's share RM 56.17 -> RM 136.17.
-- In the Cleaning P&L, November has one clean fewer (RM 80.00 charged, RM 70.00 cleaner's pay, no cleaner named).
--
-- Pre-checks, as on 3 Dec 2026 (any one that changed stops it):
--   - the job is a finished turnover of MK2-09-15, of 20 Nov, at RM 80.00, for HMPW8M9HBA's stay, never started, with
--     no cleaner and nothing else on it (photos, checklist, damage report, inspection, invoice line);
--   - its one charge is the one above (owner, November, not paid, not rolled, not record-only, nothing split from it);
--   - Jasim's 21 Nov clean is still there and done;
--   - November is neither locked (any stage) for the unit nor final for its owner.
-- On an empty database (the job is not there) nothing changes, and run again it changes nothing.
--
-- REVERSAL (the job first: the charge points at it):
--   insert into pos.tasks select * from jsonb_populate_record(null::pos.tasks, (select before_state::jsonb->'task'
--     from pos.audit_log where actor_label = 'Migration 0431' and action = 'task.cancel'));
--   insert into pos.expenses select * from jsonb_populate_record(null::pos.expenses, (select before_state::jsonb->'charge'
--     from pos.audit_log where actor_label = 'Migration 0431' and action = 'task.cancel'));
--   delete from pos.audit_log where actor_label = 'Migration 0431';
-- The rows as they were on 3 Dec 2026, should the audit rows be gone:
--   task:   {"id":"9dcb8919-ab58-48a0-8288-7170b3d27285","kind":"turnover","sync":"synced","state":"resolved","title":"Turnover after check-out","amount":8000,"due_at":null,"unit_id":"hp-unit-693a6c136bb7b003a32ebb7d","cleaner_id":null,"created_at":"2026-11-09T23:51:13.422Z","started_at":null,"updated_at":"2026-11-22T03:00:36.772Z","assignee_id":null,"cleaner_pay":7000,"completed_at":"2026-11-22T03:00:36.772Z","completed_by":"cbdd7517-4b90-4734-98f3-180e61da8ec0","instructions":null,"guest_left_at":"2026-11-20T11:00:00+08:00","next_guest_at":null,"scheduled_for":"2026-11-20T11:00:00+08:00","external_phone":null,"requires_photo":1,"reservation_id":"hp-res-E1AVIVTYU","external_client":null,"service_item_id":"svc-clean-standard","external_address":null,"cleaning_billed_sen":null,"cleaning_invoice_id":null,"cleaning_invoice_no":null}
--   charge: {"id":"ec34898b-df46-4b70-89f3-8cf3a4bf8ef4","amount":8000,"rolled":false,"paid_at":null,"task_id":"9dcb8919-ab58-48a0-8288-7170b3d27285","unit_id":"hp-unit-693a6c136bb7b003a32ebb7d","category":"cleaning","currency":"MYR","split_of":null,"charge_to":"owner","period_to":null,"reference":null,"created_at":"2026-11-22T03:00:36.994Z","created_by":"cbdd7517-4b90-4734-98f3-180e61da8ec0","owner_paid":false,"description":"Basic clean","incurred_on":"2026-11-20","period_from":null,"record_only":false,"deduct_month":"2026-11","supplier_name":null,"maintenance_id":null,"invoice_task_id":null,"parent_expense_id":null,"payment_request_id":null,"payment_request_no":null,"receipt_document_id":null,"invoice_maintenance_id":null}
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0431, dry run first.
set local search_path = pos;
set local lock_timeout = '5s';

do $$
declare
  v_job constant text := '9dcb8919-ab58-48a0-8288-7170b3d27285';
  v_charge constant text := 'ec34898b-df46-4b70-89f3-8cf3a4bf8ef4';
  v_done constant text := '2d6f5c15-73b4-40da-97a6-3854182ede8c';
  v_unit constant text := 'hp-unit-693a6c136bb7b003a32ebb7d';
  v_stay constant text := 'hp-res-E1AVIVTYU';
  v_reason constant text := 'Charged twice: the clean between HMPW8M9HBA (left 20 Nov) and HM99WH42ZP (came 21 Nov) was done on 21 Nov by Jasim. chew, 3 Dec 2026 (0431)';
  bad text;
  before_json text;
  stamp text := to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"');
begin
  if not exists (select 1 from tasks where id = v_job) then
    if exists (select 1 from audit_log where actor_label = 'Migration 0431' and action = 'task.cancel' and entity_id = v_job) then
      raise notice '0431: already taken off by this fix: nothing to do';
    else
      raise notice '0431: the cleaning job is not here (an empty database): nothing to do';
    end if;
    return;
  end if;

  -- The job as checked on 3 Dec 2026: a finished turnover of MK2-09-15, of 20 Nov, at RM 80.00, never started, no cleaner.
  select 'state ' || t.state || ', kind ' || t.kind || ', unit ' || coalesce(nullif(u.unit_code, ''), u.unit_number, '-')
         || ', stay ' || coalesce(t.reservation_id, '-') || ', price ' || coalesce(t.amount::text, '-')
         || ', started ' || coalesce(t.started_at, '-') || ', cleaner ' || coalesce(t.assignee_id::text, t.cleaner_id::text, '-')
         || ', invoice ' || coalesce(t.cleaning_invoice_id::text, '-') || ', scheduled ' || coalesce(t.scheduled_for, t.due_at, t.created_at, '-')
    into bad
    from tasks t left join units u on u.id = t.unit_id
   where t.id = v_job
     and (t.state <> 'resolved' or t.kind <> 'turnover' or t.unit_id is distinct from v_unit
          or coalesce(nullif(u.unit_code, ''), u.unit_number) is distinct from 'MK2-09-15'
          or t.reservation_id is distinct from v_stay or t.amount is distinct from 8000
          or t.started_at is not null or t.assignee_id is not null or t.cleaner_id is not null or t.cleaning_invoice_id is not null
          or to_char((coalesce(t.scheduled_for, t.due_at, t.created_at))::timestamptz at time zone 'Asia/Kuala_Lumpur', 'YYYY-MM-DD') <> '2026-11-20');
  if bad is not null then raise exception '0431: the cleaning job is not as checked on 3 Dec 2026: %', bad; end if;

  -- Nothing else on the job.
  if exists (select 1 from task_cleaners where task_id = v_job) or exists (select 1 from documents where task_id = v_job)
     or exists (select 1 from task_checklist_items where task_id = v_job) or exists (select 1 from maintenance_issues where source_task_id = v_job)
     or exists (select 1 from inspections where task_id = v_job) or exists (select 1 from expenses where invoice_task_id = v_job) then
    raise exception '0431: the job has a cleaner, photos, checklist, damage report, inspection or invoice line now';
  end if;

  -- Its one charge, as checked: Basic clean RM 80.00 of 20 Nov, the owner's, deducted in November, open.
  select string_agg(e.id || ' (' || coalesce(e.description, '-') || ', ' || e.amount || ', ' || e.charge_to || ', ' || coalesce(e.deduct_month, '-') || ')', ', ')
    into bad
    from expenses e
   where e.task_id = v_job
     and not (e.id = v_charge and e.amount = 8000 and e.category = 'cleaning' and e.charge_to = 'owner' and e.incurred_on = '2026-11-20'
              and e.deduct_month = '2026-11' and not e.rolled and not e.record_only and e.paid_at is null and not e.owner_paid);
  if bad is not null then raise exception '0431: the job''s charges are not as checked: %', bad; end if;
  if not exists (select 1 from expenses where id = v_charge and task_id = v_job) then
    raise exception '0431: the charge % is not on the job', v_charge;
  end if;
  if exists (select 1 from expenses where split_of = v_charge or parent_expense_id = v_charge) then
    raise exception '0431: something is split from the charge %', v_charge;
  end if;

  -- The clean that was done stays: Jasim's Basic clean of 21 Nov, done, RM 80.00.
  if not exists (select 1 from tasks t where t.id = v_done and t.unit_id = v_unit and t.state = 'resolved' and t.amount = 8000) then
    raise exception '0431: the 21 Nov clean (%) is not as checked', v_done;
  end if;

  -- November still open: no lock of any stage for the unit, no final statement for its owner.
  select string_agg(l.stage, ', ') into bad from owner_report_locks l where l.unit_id = v_unit and l.month = '2026-11';
  if bad is not null then raise exception '0431: November is locked for MK2-09-15 (%)', bad; end if;
  select string_agg(s.state, ', ') into bad
    from units u join owner_statements s on s.owner_id = u.owner_id and s.period_start = '2026-11-01' and s.state in ('finalised', 'sent', 'paid')
   where u.id = v_unit;
  if bad is not null then raise exception '0431: November is final for the owner of MK2-09-15 (%)', bad; end if;

  -- The audit rows the app's Cancel writes (cleanCancel.ts), with both rows whole for the reversal.
  select json_build_object('unitId', t.unit_id, 'unitNumber', 'MK2-09-15', 'reservationId', t.reservation_id, 'kind', t.kind,
                           'title', t.title, 'day', '2026-11-20', 'state', t.state, 'cleaners', null,
                           'task', to_jsonb(t), 'charge', (select to_jsonb(e) from expenses e where e.id = v_charge))::text
    into before_json
    from tasks t where t.id = v_job;
  insert into audit_log (actor_id, actor_label, action, entity_table, entity_id, before_state, after_state, source, occurred_at)
  values (null, 'Migration 0431', 'task.cancel', 'tasks', v_job, before_json,
          json_build_object('reason', v_reason, 'bulk', false)::text, 'sql', stamp),
         (null, 'Migration 0431', 'cleaning.cancel', 'reservations', v_stay, null,
          json_build_object('taskId', v_job, 'reason', v_reason, 'day', '2026-11-20')::text, 'sql', stamp);

  delete from expenses where id = v_charge;
  delete from tasks where id = v_job;

  -- After: the job and its charge are gone; the 21 Nov clean and its charge stay.
  if exists (select 1 from tasks where id = v_job) or exists (select 1 from expenses where id = v_charge or task_id = v_job) then
    raise exception '0431: not taken off as planned';
  end if;
  if not exists (select 1 from tasks where id = v_done) then raise exception '0431: the 21 Nov clean went too'; end if;
end $$;
