-- 0593_rental_ai_usage: the rental side's AI calls (draft replies to guest messages and reviews, functions/_lib/aiDraft.ts)
-- recorded beside the engine's in public.ai_usage_events (migration 0298), so each company can be billed for its own use.
-- pos_app has no right on that table and keeps none: this function, run as its owner, adds one row and reads nothing back.
-- Same shape as pos.product_category_catalog (0317). The company is The Conts, whose code in the engine is HOUZS (0046).
--
-- Additive: one function. RE-RUN: safe. Until it is applied drafts work as before and their use is not recorded.
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0593, dry run first.
-- REVERSAL: drop function pos.record_ai_usage(text, text, integer, integer, integer, integer, boolean, text, integer);
create or replace function pos.record_ai_usage(
  p_feature text, p_model text, p_input integer, p_output integer, p_cache_read integer, p_cache_write integer,
  p_ok boolean, p_error text, p_http_status integer
) returns void
language sql volatile security definer
set search_path = ''
as $$
  insert into public.ai_usage_events
    (feature, company_id, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, ok, error, http_status)
  values (p_feature, (select c.id from public.companies c where c.code = 'HOUZS'), p_model, p_input, p_output,
    p_cache_read, p_cache_write, p_ok, p_error, p_http_status)
$$;

revoke all on function pos.record_ai_usage(text, text, integer, integer, integer, integer, boolean, text, integer) from public;
grant execute on function pos.record_ai_usage(text, text, integer, integer, integer, integer, boolean, text, integer) to pos_app;
