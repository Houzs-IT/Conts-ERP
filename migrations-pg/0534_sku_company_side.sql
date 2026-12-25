-- SKUs by company (owner, 24 Dec 2026, staff list item 2): a SKU may belong to The Conts or Dream Crafter, or to both.
--   scm.mfg_products.company_side   'conts', 'dream_crafter', or null (both: every SKU so far, so nothing changes until
--                                   someone picks a company on a SKU). A person on one company is not offered the other
--                                   company's SKUs (engine scm/lib/sku-company-side.ts); management and people on both
--                                   companies see all, as for projects (migration 0364).
-- `branding` stays the furniture brand it is (AKEMI, NESTHOUZ...); it is not the company.
-- Adds a nullable column only: no row changes.
--
-- APPLY: production through the GitHub workflow "Apply migrations to production" with only=0534, dry run first.
--   The engine reads the column through to_jsonb, so its code may go live before this and simply starts limiting after.
-- REVERSAL: ALTER TABLE scm.mfg_products DROP COLUMN company_side;
set local lock_timeout = '5s';

ALTER TABLE scm.mfg_products ADD COLUMN IF NOT EXISTS company_side text
  CHECK (company_side IS NULL OR company_side IN ('conts', 'dream_crafter'));

notify pgrst, 'reload schema';
