-- The history trigger (0473) now also masks an ID number stored as id_number and a date of birth, the same rule as
-- functions/_lib/auditMask.ts. Rows already written are not changed (the trail is append-only): the history routes
-- hide them when read (functions/_lib/auditView.ts).
-- REVERSAL: create pos.audit_secret_key again with the pattern in 0473_audit_trail.sql.
set local search_path = pos;
set local lock_timeout = '5s';

create or replace function pos.audit_secret_key(k text) returns boolean language sql immutable as $$
  select lower(regexp_replace(k, '[^a-zA-Z0-9]', '', 'g'))
    ~ '(password|passcode|passwd|secret|token|apikey|privatekey|backupcode|cvv|iban|hash$|pin$|pincode|^bankaccount$|bankaccountnumber|^accountnumber$|cardnumber|^cardno$|icnumber|^icno$|nric|passportnumber|passportno|^idnumber$|^idno$|dateofbirth)'
$$;
