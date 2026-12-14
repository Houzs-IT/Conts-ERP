-- REVERSAL: alter table scm.acc_company_settings drop column if exists reno_invoice_description_conts;
--
-- The renovation progress-billing line for The Conts-branded invoices (finance, 14 Dec 2026: "For The Conts branding
-- invoice ... remove the 'refer to attached breakdown' ... 'Interior Design' also remove"; Dream Crafter keeps its
-- wording). Null = the built-in The Conts wording (acc/einvoice-settings.ts DEFAULT_RENO_DESCRIPTION_CONTS); the
-- existing reno_invoice_description stays the Dream Crafter (and any other brand's) wording.
alter table scm.acc_company_settings add column if not exists reno_invoice_description_conts text;
