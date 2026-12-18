# Brand split: Rental / Supply Chain plan

Idea from Liang: keep The Conts and Dream Crafter apart by brand, not by app. Week of 21 Dec 2026.

Branch: `feat/brand-split-rental-supply` (pushed 18 Dec, no PR yet). Live doc: https://claude.ai/artifact/SxZD3bgLFH3kgsfVBiX5q7

## Goal

1. The sidebar tabs name the business area: **Rental** and **Supply Chain**.
2. Rental is The Conts only. Dream Crafter people do not see it.
3. Supply Chain holds both brands. A sales person sees only SOs of their own side. Management and people on both sides see everything.

| Workspace | Brands inside |
|---|---|
| Rental | The Conts only |
| Supply Chain | Dream Crafter and The Conts, filtered by the person's side |

## Status (18 Dec)

- [x] Rename tabs to Rental / Supply Chain (`src/lib/navigation.ts` WORKSPACE_LABEL, `src/components/TopBar.tsx` tab title, `src/lib/itSupportModule.ts`)
- [x] Hide Rental tab for `dream_crafter` side (`groupsForSide` in navigation.ts, Sidebar.tsx, MobileTabBar.tsx)
- [x] Copy Mail center, Mailboxes, AI Connector into Supply Chain System menu (`/supply/mail`, `/supply/mail/mailboxes`, `/supply/ai-connector`)
- [x] Prod data check on SO brands (results below)
- [x] Commit + push to `feat/brand-split-rental-supply`
- [ ] Browser check 375 / 1280, light / dark
- [ ] PR
- [ ] Brand filter on sales readers (Phase 3)
- [ ] Answers from Liang (questions below)

## What already exists (no new RBAC)

| Piece | Where | Use |
|---|---|---|
| Person's side | `conts_staff.side` (conts / dream_crafter / both), set in Permissions > People | Decides menu and SO visibility |
| Brand scope for projects | `engine/backend/src/services/projectBrandScope.ts` (`loadBrandSide`, `brandVisibleSql`) + `project_brands.side` | Same rule for SOs |
| Salesperson scope for SOs | `engine/backend/src/scm/lib/salesScope.ts` `applySoScope`, `soDocOutOfScope` (own + team + `open_to_all`, bypass `scm.so.view_all`) | Brand check goes next to it |

## Prod check results (18 Dec)

- One company only: `HOUZS` named The Conts. `company_id` cannot split brands.
- `project_brands`: The Conts = `conts`, Dream Crafter = `dream_crafter`. No others.
- All 178 live SOs have a `project_id`. Side from project brand: 102 conts (86 renovation + 16 standard), 76 Dream Crafter (72 renovation + 4 standard). None without a side, none mixed.
- Line `branding` = supplier and product names (NUHOOM, NESTHOUZ, HOOKKA...). Useless for side.
- SO header `branding` equals the project brand on all 177 that have one (101 The Conts, 76 Dream Crafter). 1 SO has NULL branding (project brand The Conts).

**Decision:** no migration, no backfill. Filter on `scm.mfg_sales_orders.branding`.

## Phase 3: brand filter for sales people

Rule: when `loadBrandSide()` returns a side, hide SOs whose `branding` is the other side's brand. NULL branding stays visible to all.

`or=(branding.is.null,branding.not.in.("Dream Crafter"))` for a conts-side person. Brand names come from `project_brands`, not hardcoded.

Bypass: `scm.so.view_all`, management, side = both.

Readers to cover:

1. SO list and filters: `so-list-read.ts`, `so-list-query-filters.ts`
2. SO detail: 404 for the other side, like projects
3. SI, DO, delivery returns: `si-list-read.ts`, `do-list-read.ts`, `delivery-return-list-read.ts`
4. Search, dashboards, exports and PDF
5. AI connector: `conts/mcp/access.ts`, `conts/mcp/fence.ts`, `conts/mcp/search-route.ts`

Tests first: the brand `or` must AND with the `or` that `applySoScope` already adds. Then one test per reader: a conts sales person cannot see a Dream Crafter SO.

Edge cases:

- The 1 NULL SO stays visible to both sides. Fix it by setting its brand in the SO screen.
- A direct SO without a project gets its brand from SKU lines (supplier names), so no side, visible to all.
- Changing a project's brand later does not re-stamp its SOs.

## Phase 4 (optional): brand chip

For people who see both brands: All / The Conts / Dream Crafter chip on SO, DO, SI lists. Only if Liang wants it.

## Known gaps from the menu change

- A Dream Crafter person opening a mail link from another screen lands on Rental's `/mail` address: page works, no menu item lit.
- Phone search lists Mail center twice for people with both menus.
- Phone Settings hub AI Connector link still opens `/system/ai-connector`.
- Hiding is menu only. A typed Rental address still opens.

## Questions for Liang

1. Scope: only sales docs (SO, DO, SI, returns), or also POs, stock and customers?
2. Who counts as a sales person: anyone without `scm.so.view_all`, or a named role?
3. Must every SO have a project? Needed only for strict separation.
4. Old IT tickets prefixed The Conts · / Dream Crafter ·: leave or rename?
5. Want the brand chip (Phase 4)?
