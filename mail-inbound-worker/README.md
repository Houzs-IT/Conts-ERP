# conts-mail-inbound

Receives email for `theconts.com` and puts it in Mail Center (CONTS-0004). Cloudflare Email Routing hands each
email to this worker, which posts it to the supply chain engine:

```
POST https://conts-scm-engine.conts-erp.workers.dev/api/mail-center/inbound
```

The engine checks the `x-mail-secret` header against its own `MAIL_INBOUND_SECRET` and ignores an email it already
has (same Message-ID), so Cloudflare's retries are safe. Copied from Hookka's `mail-inbound-worker`.

Sign wrangler in to the Conts ERP account (it@houzscentury.com) for every step below.

## 1. Secrets on the engine

From `engine/backend`, one secret per command, each typed at the prompt. Use a new random value of 24 or more
characters for each of the first two, and keep them: the same values go on the worker and the cron worker.

```bash
npx wrangler secret put MAIL_INBOUND_SECRET --config wrangler.production.toml
npx wrangler secret put CONTS_CRON_SECRET --config wrangler.production.toml
npx wrangler secret put RESEND_API_KEY --config wrangler.production.toml
```

`RESEND_API_KEY` lets the engine send every email it writes, not only Mail Center (invites, purchase order emails
and the rest). Each kind has an on/off setting in the engine (`email.enabled` for all of them, then one per kind,
read by `isChannelEnabled` in `engine/backend/src/services/email.ts`): check them before adding the key.

## 2. Deploy this worker

```bash
npm ci
npx wrangler deploy
npx wrangler secret put MAIL_INBOUND_SECRET
```

`FORWARD_TO` (optional) sends a copy of every email to another inbox while you are trying it out. That inbox must
first be a verified destination in Email Routing.

## 3. The cron worker

From the repository root, the same value as the engine's `CONTS_CRON_SECRET`:

```bash
npx wrangler secret put CONTS_CRON_SECRET --config wrangler.cron.toml
```

## 4. Email Routing

Cloudflare dashboard → theconts.com → Email → Email Routing:

1. Turn it on. Cloudflare adds its MX and SPF records. The domain has no MX record today, so no mail is moved away
   from anywhere.
2. Under Routing rules, add one custom address per mailbox (for example `help@theconts.com`) with the action
   **Send to a Worker → conts-mail-inbound**. Avoid the catch-all: only addresses you choose reach the ERP.

## 5. The mailbox in the ERP

In Property OS, open Mail → Mailboxes (Full on Mail Center), add the same address and give people access to it.
Send a test email to it from outside, then reply from Mail Center.

## 6. Personal addresses

Every person with Mail access gets their own address (first.last@theconts.com) at their first sign-on, and a person
without one can ask for one in Mail Center, which a Mail Center admin approves. Each new address is listed on Team,
Mailboxes under "Waiting to be added in Cloudflare Email Routing": add it under Routing rules exactly as in step 4,
then press "Mark added" there (or leave it: the first email to it marks it). An address turned off in the ERP is
listed under "Turned off here, still in Email Routing" until its rule is deleted and marked removed. More in
`docs/MAIL-CENTER.md`.

## 7. Another domain (for example Dream Crafter's, CONTS-0081)

The same worker and engine serve a second domain. Mail for it is filed under The Conts company, like theconts.com.

1. Cloudflare: add the domain as a zone in the Conts ERP account, then repeat step 4 on it (Email Routing on, one
   custom address per mailbox, **Send to a Worker → conts-mail-inbound**).
2. Resend: add the domain and set the DNS records it lists (SPF, DKIM), so Mail Center can send from it.
3. Engine: add `MAIL_EXTRA_DOMAINS = "<the domain>"` (comma-separated for more than one) under `[vars]` in
   `engine/backend/wrangler.production.toml`, and deploy. Not in the dashboard: the next deploy replaces dashboard
   variables with the file's `[vars]`.
4. ERP: Mail → Mailboxes now accepts addresses on that domain. Add them, give people access, send a test email in
   and reply from Mail Center.
