-- REVERSAL: drop function scm.fn_do_bucket_short(uuid, uuid, text, text, text); drop and re-create the other three with their
--           bodies from 0044_scm_schema.sql and the grants below. No row is touched here.
-- 0579 - stock cost: a known cost is never replaced by 0, and the cost of goods shipped before they arrived is filled in.
--
-- THE DEFECTS
--   1. The engine calls fn_reconcile_uncosted_out, fn_reconcile_dropship_batch and fn_return_do_units_at_cost with
--      p_item_code; the functions named that parameter p_product_code, so every such call failed. Goods delivered before
--      they were received kept cost 0, and lowering a delivered line opened a new lot instead of refilling the old one.
--   2. A save with two or more items goes through fn_reconcile_uncosted_outs (0250), which does reach the function. For a
--      delivery order still short it set the movement's cost to the sum of its lot consumptions, 0 when it has none, so a
--      cost already known was lost.
--   3. fn_return_do_units_at_cost ordered by a column that does not exist (created_at; it is consumed_at).
--   4. Units a delivery order gave back were read as a shortage and taken from stock again.
--
-- THE FIX
--   The parameter is p_item_code, so the code already running reaches the functions. A reconcile only adds the cost of
--   what it took. Units given back are not a shortage (fn_do_bucket_short). Same bodies as Houzs, without its hard-binding
--   hold, which Conts does not have.
--
-- Costs already saved wrong are not changed here; a short delivery order is filled in by the next receipt of its item.
set local lock_timeout = '5s';

drop function scm.fn_reconcile_uncosted_out(uuid, text, text, timestamptz, uuid);
drop function scm.fn_reconcile_dropship_batch(uuid, text, text, text, uuid);
drop function scm.fn_return_do_units_at_cost(uuid, uuid, text, text, text, integer, integer, uuid, text);

CREATE FUNCTION scm.fn_do_bucket_short(p_do_id uuid, p_warehouse_id uuid, p_item_code text, p_variant_key text, p_batch_no text)
 RETURNS integer
 LANGUAGE sql
 STABLE
 SET search_path TO 'scm', 'pg_temp'
AS $function$
  SELECT COALESCE(SUM(
           CASE WHEN m.movement_type = 'OUT' THEN
             ABS(m.qty) - COALESCE((SELECT SUM(c.qty_consumed)
                                      FROM scm.inventory_lot_consumptions c
                                     WHERE c.movement_id = m.id), 0)
           ELSE
             /* An old return that opened a lot of its own put its units THERE and
                left the OUT's consumption in place: only units with no such lot
                behind them came off the OUT. */
             - GREATEST(0, m.qty - COALESCE((SELECT SUM(l.qty_remaining + COALESCE((
                                               SELECT SUM(c.qty_consumed)
                                                 FROM scm.inventory_lot_consumptions c
                                                WHERE c.lot_id = l.id), 0))
                                               FROM scm.inventory_lots l
                                              WHERE l.movement_id = m.id), 0))
           END), 0)::integer
    FROM scm.inventory_movements m
   WHERE m.source_doc_type = 'DO'
     AND m.source_doc_id   = p_do_id
     AND m.movement_type IN ('OUT', 'IN')
     AND m.warehouse_id    = p_warehouse_id
     AND m.item_code       = p_item_code
     AND COALESCE(m.variant_key, '') = COALESCE(p_variant_key, '')
     AND m.batch_no IS NOT DISTINCT FROM p_batch_no;
$function$;

CREATE FUNCTION scm.fn_reconcile_uncosted_out(p_warehouse_id uuid, p_item_code text, p_variant_key text, p_before_ts timestamp with time zone, p_created_by uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'scm', 'pg_temp'
AS $function$
DECLARE
  v_out       RECORD;
  v_lot       RECORD;
  v_already   INTEGER;
  v_short     INTEGER;
  v_take      INTEGER;
  v_consumed  INTEGER := 0;
  v_added_sen BIGINT;
BEGIN
  FOR v_out IN
    SELECT m.id, m.qty, m.company_id, m.batch_no,
           m.source_doc_type, m.source_doc_id, m.source_doc_no
      FROM scm.inventory_movements m
     WHERE m.movement_type   = 'OUT'
       AND m.warehouse_id     = p_warehouse_id
       AND m.item_code     = p_item_code
       AND COALESCE(m.variant_key, '') = COALESCE(p_variant_key, '')
       AND m.source_doc_type  = 'DO'
       AND m.created_at       < p_before_ts
       AND EXISTS (
         SELECT 1 FROM scm.delivery_orders d
          WHERE d.id = m.source_doc_id
            AND COALESCE(d.is_dropship, FALSE) = FALSE
            AND UPPER(COALESCE(d.status::text, '')) <> 'CANCELLED'
       )
       /* The mirror exclusion — STRICT-BATCH LINES ONLY (see the header). A
          committed SOFA OUT belongs to the batched reconcile, because costing it
          from an arbitrary lot means another dye lot. A committed MATTRESS OUT
          has no dye lot to protect and MUST stay repairable here, or a cancelled
          / re-raised PO would strand its COGS at RM0 for good — which is what
          this migration exists to stop, not to cause. */
       AND NOT (
         m.batch_no IS NOT NULL
         AND EXISTS (
           SELECT 1 FROM scm.delivery_order_items di
            WHERE di.delivery_order_id     = m.source_doc_id
              AND di.committed_po_batch_no = m.batch_no
              AND di.item_code             = m.item_code
              AND COALESCE(di.committed_variant_key, '') = COALESCE(m.variant_key, '')
              AND di.committed_batch_strict = TRUE
         )
       )
     ORDER BY m.created_at ASC, m.id ASC
     FOR UPDATE OF m
  LOOP
    SELECT COALESCE(SUM(qty_consumed), 0) INTO v_already
      FROM scm.inventory_lot_consumptions
     WHERE movement_id = v_out.id;
    v_short := ABS(v_out.qty) - v_already;
    CONTINUE WHEN v_short <= 0;
    /* Units this DO gave back are not a shortage. */
    v_short := LEAST(v_short, scm.fn_do_bucket_short(
      v_out.source_doc_id, p_warehouse_id, p_item_code, p_variant_key, v_out.batch_no));
    CONTINUE WHEN v_short <= 0;
    v_added_sen := 0;
    FOR v_lot IN
      SELECT id, qty_remaining, unit_cost_sen, company_id
        FROM scm.inventory_lots
       WHERE warehouse_id = p_warehouse_id
         AND item_code = p_item_code
         AND COALESCE(variant_key, '') = COALESCE(p_variant_key, '')
         AND company_id   = v_out.company_id
         AND qty_remaining > 0
       ORDER BY received_at ASC, id ASC
       FOR UPDATE
    LOOP
      EXIT WHEN v_short <= 0;
      v_take := LEAST(v_lot.qty_remaining, v_short);

      UPDATE scm.inventory_lots
         SET qty_remaining = qty_remaining - v_take
       WHERE id = v_lot.id;

      INSERT INTO scm.inventory_lot_consumptions (
        lot_id, warehouse_id, item_code, variant_key,
        qty_consumed, unit_cost_sen, total_cost_sen,
        source_doc_type, source_doc_id, source_doc_no, movement_id, created_by,
        company_id
      ) VALUES (
        v_lot.id, p_warehouse_id, p_item_code, COALESCE(p_variant_key, ''),
        v_take, v_lot.unit_cost_sen, v_take * v_lot.unit_cost_sen,
        v_out.source_doc_type, v_out.source_doc_id, v_out.source_doc_no,
        v_out.id, p_created_by, v_lot.company_id
      );

      v_short    := v_short - v_take;
      v_consumed := v_consumed + v_take;
      v_added_sen := v_added_sen + v_take::BIGINT * COALESCE(v_lot.unit_cost_sen, 0);
    END LOOP;

    IF v_added_sen > 0 THEN
      UPDATE scm.inventory_movements m
         SET total_cost_sen = COALESCE(m.total_cost_sen, 0) + v_added_sen,
             unit_cost_sen  = CASE WHEN ABS(m.qty) > 0
                                   THEN (COALESCE(m.total_cost_sen, 0) + v_added_sen) / ABS(m.qty) ELSE 0 END
       WHERE m.id = v_out.id;
    END IF;
  END LOOP;

  RETURN v_consumed;
END;
$function$;

CREATE FUNCTION scm.fn_reconcile_dropship_batch(p_warehouse_id uuid, p_item_code text, p_variant_key text, p_batch_no text, p_created_by uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'scm', 'pg_temp'
AS $function$
DECLARE
  v_out         RECORD;
  v_lot         RECORD;
  v_already     INTEGER;
  v_short       INTEGER;
  v_take        INTEGER;
  v_consumed    INTEGER := 0;
  v_added_sen   BIGINT;
BEGIN
  IF p_batch_no IS NULL THEN
    RETURN 0;
  END IF;

  FOR v_out IN
    SELECT m.id, m.qty, m.source_doc_type, m.source_doc_id, m.source_doc_no
      FROM scm.inventory_movements m
     WHERE m.movement_type = 'OUT'
       AND m.warehouse_id  = p_warehouse_id
       AND m.item_code  = p_item_code
       AND COALESCE(m.variant_key, '') = COALESCE(p_variant_key, '')
       AND m.batch_no      = p_batch_no
       AND m.source_doc_type = 'DO'
       AND EXISTS (
         SELECT 1 FROM scm.delivery_orders d
          WHERE d.id = m.source_doc_id
            AND UPPER(COALESCE(d.status::text, '')) <> 'CANCELLED'
            AND (
              d.is_dropship = TRUE
              OR EXISTS (
                SELECT 1 FROM scm.delivery_order_items di
                 WHERE di.delivery_order_id       = d.id
                   AND di.committed_po_batch_no   = p_batch_no
                   AND di.item_code               = p_item_code
                   /* Scoped to the VARIANT too, for symmetry with the OUT loop
                      above (which is variant-keyed). Two lines of one DO can
                      carry the same item_code in different fabrics; without
                      this they cross-claim each other's batch. */
                   AND COALESCE(di.committed_variant_key, '') = COALESCE(p_variant_key, '')
              )
            )
       )
     ORDER BY m.created_at ASC, m.id ASC
     FOR UPDATE OF m
  LOOP
    SELECT COALESCE(SUM(qty_consumed), 0) INTO v_already
      FROM scm.inventory_lot_consumptions
     WHERE movement_id = v_out.id;
    v_short := ABS(v_out.qty) - v_already;
    CONTINUE WHEN v_short <= 0;
    /* Units this DO gave back are not a shortage. */
    v_short := LEAST(v_short, scm.fn_do_bucket_short(
      v_out.source_doc_id, p_warehouse_id, p_item_code, p_variant_key, p_batch_no));
    CONTINUE WHEN v_short <= 0;

    v_added_sen := 0;
    FOR v_lot IN
      SELECT id, qty_remaining, unit_cost_sen, company_id
        FROM scm.inventory_lots
       WHERE warehouse_id = p_warehouse_id
         AND item_code = p_item_code
         AND COALESCE(variant_key, '') = COALESCE(p_variant_key, '')
         AND batch_no     = p_batch_no
         AND qty_remaining > 0
       ORDER BY received_at ASC, id ASC
       FOR UPDATE
    LOOP
      EXIT WHEN v_short <= 0;
      v_take := LEAST(v_lot.qty_remaining, v_short);

      UPDATE scm.inventory_lots
         SET qty_remaining = qty_remaining - v_take
       WHERE id = v_lot.id;

      INSERT INTO scm.inventory_lot_consumptions (
        lot_id, warehouse_id, item_code, variant_key,
        qty_consumed, unit_cost_sen, total_cost_sen,
        source_doc_type, source_doc_id, source_doc_no, movement_id, created_by,
        company_id
      ) VALUES (
        v_lot.id, p_warehouse_id, p_item_code, p_variant_key,
        v_take, v_lot.unit_cost_sen, v_take * v_lot.unit_cost_sen,
        v_out.source_doc_type, v_out.source_doc_id, v_out.source_doc_no, v_out.id, p_created_by,
        v_lot.company_id
      );

      v_short    := v_short - v_take;
      v_consumed := v_consumed + v_take;
      v_added_sen := v_added_sen + v_take::BIGINT * COALESCE(v_lot.unit_cost_sen, 0);
    END LOOP;

    IF v_added_sen > 0 THEN
      UPDATE scm.inventory_movements m
         SET total_cost_sen = COALESCE(m.total_cost_sen, 0) + v_added_sen,
             unit_cost_sen  = CASE WHEN ABS(m.qty) > 0
                                   THEN (COALESCE(m.total_cost_sen, 0) + v_added_sen) / ABS(m.qty) ELSE 0 END
       WHERE m.id = v_out.id;
    END IF;
  END LOOP;

  RETURN v_consumed;
END;
$function$;

CREATE FUNCTION scm.fn_return_do_units_at_cost(p_do_id uuid, p_warehouse_id uuid, p_item_code text, p_variant_key text, p_batch_no text, p_qty integer, p_correction_seq integer, p_performed_by uuid, p_notes text)
 RETURNS TABLE(qty_returned integer, qty_costed integer, qty_uncosted integer, cost_restored_sen bigint)
 LANGUAGE plpgsql
 SET search_path TO 'scm', 'pg_temp'
AS $function$
DECLARE
  v_con       RECORD;
  v_need      INTEGER := p_qty;
  v_take      INTEGER;
  v_costed    INTEGER := 0;
  v_cost      BIGINT  := 0;
  v_in_id     UUID;
  v_doc_no    TEXT;
  v_name      TEXT;
  v_company   BIGINT;
BEGIN
  IF p_qty IS NULL OR p_qty <= 0 THEN
    RETURN QUERY SELECT 0, 0, 0, 0::BIGINT;
    RETURN;
  END IF;

  -- Bucket identity for the balancing row. Read from the DO's own movements so
  -- the IN matches the OUT it compensates (name, doc number, company) instead of
  -- being re-derived from the document and drifting.
  SELECT MAX(m.source_doc_no), MAX(m.product_name), MAX(m.company_id)
    INTO v_doc_no, v_name, v_company
    FROM scm.inventory_movements m
   WHERE m.source_doc_type = 'DO'
     AND m.source_doc_id   = p_do_id
     AND m.warehouse_id    = p_warehouse_id
     AND m.item_code    = p_item_code
     AND COALESCE(m.variant_key, '') = COALESCE(p_variant_key, '')
     AND m.batch_no IS NOT DISTINCT FROM p_batch_no;

  -- 1. Unwind this bucket's lot consumptions, newest first, up to p_qty units.
  --    Each unit goes back to the lot that paid for it, at that lot's cost.
  FOR v_con IN
    SELECT c.id, c.lot_id, c.qty_consumed, c.unit_cost_sen
      FROM scm.inventory_lot_consumptions c
      JOIN scm.inventory_movements mo ON mo.id = c.movement_id
     WHERE mo.source_doc_type = 'DO'
       AND mo.source_doc_id   = p_do_id
       AND mo.movement_type   = 'OUT'
       AND mo.warehouse_id    = p_warehouse_id
       AND mo.item_code    = p_item_code
       AND COALESCE(mo.variant_key, '') = COALESCE(p_variant_key, '')
       AND mo.batch_no IS NOT DISTINCT FROM p_batch_no
     ORDER BY c.consumed_at DESC, c.id DESC
     FOR UPDATE OF c
  LOOP
    EXIT WHEN v_need <= 0;
    v_take := LEAST(v_need, v_con.qty_consumed);
    IF v_take <= 0 THEN
      CONTINUE;
    END IF;

    UPDATE scm.inventory_lots
       SET qty_remaining = qty_remaining + v_take
     WHERE id = v_con.lot_id;

    IF v_take >= v_con.qty_consumed THEN
      -- Wholly returned: the consumption never happened. Deleting rather than
      -- zeroing matches fn_reverse_do_out — a 0-qty consumption row still reads
      -- as "this DO consumed this lot" to every report that joins on it.
      DELETE FROM scm.inventory_lot_consumptions WHERE id = v_con.id;
    ELSE
      UPDATE scm.inventory_lot_consumptions
         SET qty_consumed  = qty_consumed - v_take,
             total_cost_sen = (qty_consumed - v_take) * COALESCE(unit_cost_sen, 0)
       WHERE id = v_con.id;
    END IF;

    v_costed := v_costed + v_take;
    v_cost   := v_cost + (v_take::BIGINT * COALESCE(v_con.unit_cost_sen, 0));
    v_need   := v_need - v_take;
  END LOOP;

  -- 2. Restamp every OUT in the bucket from the consumptions that SURVIVED, so
  --    the shipment's COGS is what is still shipped. Same shape as 0088's
  --    re-stamp. An OUT whose consumptions are all gone lands on 0, correctly.
  UPDATE scm.inventory_movements m
     SET total_cost_sen = sub.total_cost,
         unit_cost_sen  = CASE WHEN ABS(m.qty) > 0 THEN sub.total_cost / ABS(m.qty) ELSE 0 END
    FROM (
      SELECT mo.id AS movement_id,
             COALESCE((SELECT SUM(c.total_cost_sen)
                         FROM scm.inventory_lot_consumptions c
                        WHERE c.movement_id = mo.id), 0) AS total_cost
        FROM scm.inventory_movements mo
       WHERE mo.source_doc_type = 'DO'
         AND mo.source_doc_id   = p_do_id
         AND mo.movement_type   = 'OUT'
         AND mo.warehouse_id    = p_warehouse_id
         AND mo.item_code    = p_item_code
         AND COALESCE(mo.variant_key, '') = COALESCE(p_variant_key, '')
         AND mo.batch_no IS NOT DISTINCT FROM p_batch_no
    ) sub
   WHERE m.id = sub.movement_id;

  -- 3. ONE balancing IN so the movement ledger nets to the physical truth. Cost 0
  --    and its minted lot closed: the value went back into the ORIGINAL lots in
  --    step 1, and a second lot here would double-count both stock and cost.
  INSERT INTO scm.inventory_movements (
    movement_type, warehouse_id, item_code, variant_key, product_name,
    qty, batch_no, source_doc_type, source_doc_id, source_doc_no,
    correction_seq, performed_by, notes, company_id
  ) VALUES (
    'IN', p_warehouse_id, p_item_code, COALESCE(p_variant_key, ''), v_name,
    p_qty, p_batch_no, 'DO', p_do_id, v_doc_no,
    p_correction_seq, p_performed_by,
    COALESCE(p_notes, 'Resync: line qty reduced / line deleted (shipped DO).')
      || ' Original lots restored at original cost'
      || CASE WHEN v_need > 0
              THEN ' (' || v_need || ' unit(s) had no cost to return - uncosted at shipment).'
              ELSE '.' END,
    v_company
  ) RETURNING id INTO v_in_id;

  UPDATE scm.inventory_lots SET qty_remaining = 0 WHERE movement_id = v_in_id;
  UPDATE scm.inventory_movements SET total_cost_sen = 0, unit_cost_sen = 0 WHERE id = v_in_id;

  RETURN QUERY SELECT p_qty, v_costed, v_need, v_cost;
END;
$function$;

revoke all on function scm.fn_do_bucket_short(uuid, uuid, text, text, text) from public, anon, authenticated;
grant execute on function scm.fn_do_bucket_short(uuid, uuid, text, text, text) to service_role, pos_app, scm_engine;
revoke all on function scm.fn_reconcile_uncosted_out(uuid, text, text, timestamptz, uuid) from public, anon, authenticated;
grant execute on function scm.fn_reconcile_uncosted_out(uuid, text, text, timestamptz, uuid) to service_role, pos_app, scm_engine;
revoke all on function scm.fn_reconcile_dropship_batch(uuid, text, text, text, uuid) from public, anon, authenticated;
grant execute on function scm.fn_reconcile_dropship_batch(uuid, text, text, text, uuid) to service_role, pos_app, scm_engine;
revoke all on function scm.fn_return_do_units_at_cost(uuid, uuid, text, text, text, integer, integer, uuid, text) from public, anon, authenticated;
grant execute on function scm.fn_return_do_units_at_cost(uuid, uuid, text, text, text, integer, integer, uuid, text) to service_role, pos_app, scm_engine;
