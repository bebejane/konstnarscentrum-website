# Fortnox integration — testing guide

Everything below runs against the **dev DatoCMS environment** (`DATOCMS_ENVIRONMENT=dev` in `.env`). Do not run these against production data. Only the `ost` region is enabled (`FORTNOX_ENABLED_REGIONS` in `lib/fortnox/constants.ts`) during testing.

> **Check the environment first.** `.env` is a single shared file and may currently point at `main` and/or a **live** Fortnox company. Before running anything that writes, verify both: `grep DATOCMS_ENVIRONMENT .env` and `pnpm fortnoxenv` (reports SANDBOX vs LIVE). Creating an invoice is not reversible from the scripts.

## Safety rails

- **Email allowlist** — `.env` sets `FORTNOX_EMAIL_ALLOWLIST=bjorn@konst-teknik.se,mattias@konst-teknik.se`. When invoices are created, only these emails get the Fortnox email. Unset the var (leave empty) in production so everyone is emailed.
- **Region guard** — `FORTNOX_ENABLED_REGIONS = ['ost']`. Nothing outside that region is touched.
- **Wrong-customer guard** — `syncMemberToFortKnox` (`lib/fortnox/sync.ts`) only overwrites a Fortnox customer it can *prove* belongs to the member: its `ExternalReference` must match the member id, or — when no reference is stored — its email must match. A stored customer number pointing at another member, an ambiguous email (several customers share it), or a write that would change nothing is **skipped** and logged (HTTP 200, `{ skipped: true, reason }`) instead of overwriting the wrong customer. The bulk `syncfortknox` script refuses the same ambiguous/foreign links.
- **Amount** — the yearly amount is *not* in `.env` or in code: it comes from the region's **Medlemsavgift per år** (`region.invoice_amount`) in DatoCMS, one value per region. There is no fallback — invoicing a region without an amount fails with an error (API 400 / plugin banner / script exit), so set it before creating invoices. A 0-amount is rejected by Fortnox.
- **Invoice e-mail text and subject** — optional, per region: **Text i faktura mail** (`region.invoice_email_text`) and **Invoice e-post rubrik** (`region.invoice_email_subject`), both upserted by `pnpm run migrateinvoiceemail`. Empty means Fortnox's own default e-mail. When set they are sent as the invoice's `EmailInformation.EmailBody` / `EmailSubject`; the body is trimmed but otherwise untouched (line breaks are sent as `\n` — how Fortnox renders them in the HTML mail is *unverified*: check the received mail in the roundtrip test before writing multi-paragraph texts), the subject is collapsed to one line. Fortnox requires a subject as soon as `EmailInformation` is sent — without one the send fails with `2001578` ("Ämne för e-post saknas") — so an empty subject falls back to `Medlemsavgift <år>` whenever a body or a test recipient is sent.
- **Test invoice** — the invoices plugin shows a *Testfaktura* button only when the region has a usable **Test email** (`region.test_email`, e.g. `karin@karinwillen.se` on Öst). It creates one real Fortnox invoice and e-mails it to that address instead of to the member, writes **no** DatoCMS `invoice` record (so the member stays invoiceable for the year) and leaves the invoice in Fortnox. It **ignores `FORTNOX_EMAIL_ALLOWLIST`**, and it is **not** limited to sandbox companies: on a live company it is a real document against a real customer, left behind.
- **Vilande medlemmar** — members with **Vilande** (`member.inactive`) ticked are never invoiced: both invoice endpoints skip them (`isEligibleForInvoice`, reason `inactive`), `createAnnualInvoiceForMember` refuses them (so the roundtrip script cannot invoice one either), and the plugin table marks them and leaves them out of the “Skicka fakturor” count. Only a literal `true` counts — `null`/`false` are invoiceable. The Fortnox customer sync is deliberately unaffected.

## Prerequisites

1. `.env` must contain `FORTNOX_CLIENT_ID`, `FORTNOX_CLIENT_SECRET`, and per-region refresh token for `ost`:
   - `FORTNOX_OST_REFRESH_TOKEN` (access tokens are *not* required — they're fetched via refresh and only live in process memory; a static `FORTNOX_OST_ACCESS_TOKEN` is optional and only used as a last-resort fallback)
2. If the token is missing, authorize via the OAuth callback:

   ```
   https://apps.fortnox.se/oauth-v1/auth?client_id=<CLIENT_ID>&redirect_uri=http://localhost:3000/api/fortnox/callback&scope=customer%20invoice%20companyinformation&access_type=offline&response_type=code&state=ost

   Notes:
   - Scopes are separated with `%20` (URL-encoded space), per Fortnox docs — `+` separators can be parsed as a single literal scope and rejected with `invalid_scope`.
   - `companyinformation` is required for GET /companyinformation (`lib/fortnox/company.ts`). It must also be selected on the integration in the **Fortnox Developer Portal** ("Select scopes" on the integration) or the auth URL is rejected with `invalid_scope`.
   - Re-authorize whenever scopes change — the scopes are bound to the refresh token and cannot be added to an already-issued token.
   - `pnpm fortnoxlogin` prints the same URL filled in from `.env` (add `--open` to launch the browser). Log into the target company first — the token belongs to whichever company approves the consent.
   ```

   With the dev server running, the callback prints the `FORTNOX_OST_REFRESH_TOKEN` line to paste into `.env`.

## Token persistence on Vercel (Turso database)

Fortnox **rotates** the refresh token on every OAuth refresh — the old one is
invalidated. On Vercel the `.env` file isn't writable, so rotated tokens are
persisted to a **Turso database** (SQLite, libSQL driver) via
**Drizzle ORM** (`lib/db/`), one row per region in the `fortnox_tokens` table.

How `lib/fortnox/tokenStore.ts` picks a backend per write/read:

- **Database configured** (`TURSO_DATABASE_URL` set, `TURSO_AUTH_TOKEN` for
  remote) → read the freshest token from `fortnox_tokens`, write rotated tokens
  there. The table is created lazily (`CREATE TABLE IF NOT EXISTS`) on first use.
- **No database** (local dev/scripts without Turso) → write rotated tokens back
  to `.env` (current `FORTNOX_<REGION>_REFRESH_TOKEN`). The env value is the
  bootstrap: the first refresh on Vercel reads it if the table is empty, then
  stores the rotated result. Local dev can also point `TURSO_DATABASE_URL` at a
  `file:local.db` to exercise the same code path.

`lib/fortnox/auth.ts` also caches access tokens in-memory per region (4.5 min
TTL) to minimize refreshes, and on a failed refresh re-reads the database once
before throwing (a statically configured `FORTNOX_<REGION>_ACCESS_TOKEN` is used
only if present — it is *not* required).

### Vercel setup (one time)

1. Create a Turso database (dashboard or `turso` CLI) and copy the `libsql://…`
   URL + auth token.
2. Add these env vars in the project's Production environment:
   - `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`
   - `FORTNOX_OST_REFRESH_TOKEN` (current value from `.env` — the *latest* one,
     since old values are invalidated by rotation)
   - `FORTNOX_CLIENT_ID`, `FORTNOX_CLIENT_SECRET`
3. Locally, make sure `.env` has the same `TURSO_*`, then run:
   ```
   pnpm db:setup       # create the table (idempotent)
   pnpm db:backfill    # copy current tokens (KV/.env) into the database (one time)
   ```
   Verify with `pnpm fortnoxenv` (reads from Turso) or `npm run testfortnox`.

### Why not Fortnox Client Credentials?

Fortnox offers `grant_type=client_credentials` + a `TenantId` header (no
refresh token at all). Tried it — Fortnox returns
`401 consent_not_found`: client credentials require a consent created with
`account_type=service`, which doesn't apply to this app's CurrentCustomer
token. So rotation + Turso persistence is the mechanism used.

### If the token chain ever breaks

The `FORTNOX_OST_REFRESH_TOKEN` in the Vercel env is only the bootstrap. As
long as a refresh succeeds at least once every ~60 days (the daily cron does),
Turso keeps a valid rotated token. If it expires or the consent is revoked, the
OAuth callback re-issues everything: run the URL above again, update the Vercel
env bootstrap token, and a stale database token is harmless (next refresh
overwrites it).

### Switching / verifying the Fortnox environment (sandbox vs live)

`pnpm fortnoxenv` reports which Fortnox company the refresh token configured in
`.env` points to, and keeps the two token stores (`.env` + database) consistent
— the database is preferred when reading tokens, so a stale database token
silently shadows `.env`:

```
pnpm fortnoxenv                          # validate + report + sync current token(s)
pnpm fortnoxenv --region ost             # single region
```

To switch environment, edit `FORTNOX_OST_REFRESH_TOKEN` in `.env` manually
(sandbox token ↔ live token), then run `pnpm fortnoxenv` again. It refreshes the
token (Fortnox rotates it), calls `/companyinformation`, and classifies the
result as **SANDBOX** (org number `555555-5555` / "(dev)" name) or **LIVE**. The
rotated token is written back to both `.env` and KV so the two stores can't
diverge. Exit code 1 means the token is invalid/rotated — re-authorize via the
OAuth URL and paste the fresh token into `.env`.

## 1. Unit tests (no network / no credentials)

```
npm run test:fortnox
```

Covers invoice status mapping, eligibility logic, the member→customer mapping, and the email allowlist. No Fortnox or DatoCMS access required.

## 2. Connectivity smoke test

```
npm run testfortnox
```

Refreshes the token and lists customers read-only for `ost`. Confirms OAuth refresh + API wiring. Expected:

```
[ost] OK — <N> customers
  - <CustomerNumber>: <Name> <email>
```

Use this first; it will tell you whether `.env` tokens are valid.

## 3. Single-member round-trip

```
npm run syncfortknox          # first run only: link/create customers for all members
npm run testroundtrip -- bjorn@konst-teknik.se 2026
```

Creates an annual invoice in the Fortnox sandbox for one member, sends the Fortnox email **only if the email is allowlisted**, creates + links the DatoCMS `invoice` record, fetches the Fortnox status, then runs the payment-status sync. Verify afterward in the DatoCMS dev UI that the member now has a linked `invoice` record. The script prints the region's amount and exits with an error if it isn't set — the invoice row is priced from `region.invoice_amount`.

## 4. Manual endpoint smoke tests

These are the same endpoints the DatoCMS plugin and the daily cron call. Use Basic Auth (`BASIC_AUTH_USER` / `BASIC_AUTH_PASSWORD` from `.env`).

The plugin itself only shows the **Fakturera** sidebar item and the member-export
outlet to roles whose region is in `FORTNOX_ENABLED_REGIONS` (`lib/fortnox/enabledRegions.ts`,
currently `ost`; the global `Admin` role maps to it). The plugin endpoints below
apply the same rule: an unknown region is `400`, a region that is not
Fortnox-enabled is `403`. The role is resolved from `regions.json`, which is
generated from the DatoCMS roles (`roleId`), so both role names and region slugs
are accepted.

- **Bulk invoice creation** (warning: emails allowed members):

  ```
  curl -u konstnarscentrum:<password> -X POST http://localhost:3000/api/fortnox/invoices \
    -H "Content-Type: application/json" -d '{"invoiceYear": 2026}'
  ```

  Idempotent per `invoice_year` — members already invoiced for the year are skipped. Returns **400** without creating anything if a Fortnox-enabled region that has members lacks **Medlemsavgift per år**.

- **Test invoice** (the plugin's *Testfaktura* button):

  ```
  curl -u konstnarscentrum:<password> -X POST http://localhost:3000/api/fortnox/plugin/test-invoice \
    -H "Content-Type: application/json" -d '{"role": "ost"}'
  ```

  Creates ONE invoice exactly like the annual run and e-mails it to the region's
  **Test email** (`region.test_email`) instead of to a member. The customer is the
  member whose e-mail *is* the test address, otherwise the first member with a
  Fortnox customer number. **No DatoCMS `invoice` record is written**, so the
  member stays invoiceable for the year. Returns **400** when the region has no
  usable test address or no amount.

- **Payment status sync** (the daily cron at `0 6 * * *`):

  ```
  curl -u konstnarscentrum:<password> http://localhost:3000/api/fortnox/sync-status
  ```

- **Customer sync (DatoCMS webhook)**:

  ```
  curl -u konstnarscentrum:<password> -X POST http://localhost:3000/api/fortnox/customer-sync \
    -H "Content-Type: application/json" \
    -d '{"entity_type":"item","event_type":"item::create","related_entities":[{"id":"TYPE_ID","attributes":{"api_key":"member"}}],"entity":{"id":"MEMBER_ID","attributes":{"email":"bjorn@konst-teknik.se","first_name":"Björn","last_name":"Test","city":"Norrköping","region":"143685113"}}}'
  ```

  A new member (no `fortnox_customer_number`) is created in Fortnox for `ost` and
  the returned number is written back to the DatoCMS member. Re-run the same curl
  with the number added to confirm it updates instead of recreating. The customer
  sync mirrors `first_name`/`last_name`, `email`, `address` → `Address1`,
  `postal_code` → `ZipCode`, `city` → `City`, `ssn` → `OrganisationNumber`
  (the member's personnummer, in `YYMMDD-XXXX` format — only written when the
  member has one; an empty `ssn` never clears Fortnox's existing value) and
  always `CountryCode` = `SE`. A blank member value is sent as
  Fortnox's `API_BLANK`, so clearing the address in DatoCMS clears it in Fortnox
  too (the register was imported into DatoCMS first, so this only ever follows a
  member who really has no address; clears against an already-empty Fortnox field
  are dropped as redundant). To register the real webhook in the DatoCMS
  project: **Project settings → Webhooks**,
  event type *Item*, events *Create* + *Update*, URL
  `https://<site>/api/fortnox/customer-sync`, HTTP Basic Auth
  (`BASIC_AUTH_USER` / `BASIC_AUTH_PASSWORD`). Non-member events are skipped
  with a 200.

- **Member invoices API** (requires a logged-in member session):

  ```
  curl http://localhost:3000/api/fortnox/member-invoices -H "Cookie: <session-cookie>"
  ```

## 5. Simulating payment

In the Fortnox sandbox (or via the API), mark the invoice as paid — set status `FULLYPAID` / a `FinalPayDate` or zero the balance — then re-run the sync:

```
npm run testroundtrip -- bjorn@konst-teknik.se 2026   # re-run also fine
# or
curl -u konstnarscentrum:<password> http://localhost:3000/api/fortnox/sync-status
```

Verify the DatoCMS `invoice` record's `payment_status` and `payment_date` update.

## 6. Browser check

Log in as a test member (dev) and open `/konstnar/konto/fakturor`. Confirm the linked invoices render with correct year, belopp and status, and that the "Visa mina fakturor" button on the account page works.

## 7. Fortnox → DatoCMS address import (one-off)

`pnpm importaddress` copies each Öst member's street address and postal code
from their Fortnox customer (`Address1` / `ZipCode`) into the member's
`address` / `postal_code` fields.

```
pnpm importaddress                                     # plan only → docs/fortnox-address-import.csv
pnpm importaddress --fork --apply                      # fork main → address-import-<date> + write
pnpm importaddress --target address-import-<date> --include-review --apply
```

- **Never writes to `main` or `dev`.** `--apply` requires `--fork` (it creates an
  `address-import-*` environment forked from `--source`, default `main`) or an
  existing `--target address-import-*` environment. Promoting the fork to
  primary is manual, in the DatoCMS UI.
- **Never writes to Fortnox.** It only calls `listCustomers` — which still
  rotates the Öst refresh token, so run `pnpm fortnoxenv` first.
- **Identity-gated.** A member is imported only when the customer is provably
  theirs: `ExternalReference` equals the member id, or name **and** email match.
  Name-only / email-only matches (nicknames, married names, diacritics, changed
  email) are listed as `review` and imported only with `--include-review`.
  Customers that match neither are never imported (`mismatch`) — a stored
  `fortnox_customer_number` alone is not treated as proof.
- Postal codes are normalised to `123 45`; anything that is not five digits is
  reported and skipped (the address is still written).
- Other flags: `--include-city` (also fill an empty `city`), `--overwrite`
  (replace an address the member already has), `--limit <n>`, `--out <csv>`,
  `--name <env>`. Re-running against the same fork reports the members as
  `already up to date` and writes nothing.

Every row of `docs/fortnox-address-import.csv` carries the status (`import`,
`review`, `mismatch`, `shared-number`, `missing-customer`, `no-customer-number`,
`no-address`, `existing`) plus both current values and the proposed ones, so the
plan can be reviewed before and after applying it.

## Rollout checklist (later, outside dev)

- Set **Medlemsavgift per år** on every region in DatoCMS (field `region.invoice_amount`,
  added by `pnpm run migrateinvoiceamount`) — invoicing is refused for a region
  without it.
- Optionally set **Text i faktura mail** and **Invoice e-post rubrik** on the regions
  (fields `region.invoice_email_text` / `region.invoice_email_subject`, added by
  `pnpm run migrateinvoiceemail`). Empty = Fortnox's default e-mail.
- Sales account: the invoice row always sets `AccountNumber` (default **3013**, the
  account used for the 2021 membership invoices). Override per region with
  `FORTNOX_<REGION>_INVOICE_ACCOUNT` or globally with `FORTNOX_INVOICE_ACCOUNT`.
  Without an explicit account Fortnox falls back to the company's default sales
  account, and when that default is inactive/missing the invoice fails with error
  `2001304` ("Förvalt konto för Försäljning är inaktivt eller finns inte i kontoplanen").
- Clear `FORTNOX_EMAIL_ALLOWLIST` so all members get emailed.
- Test on one real region (add its slug to `FORTNOX_ENABLED_REGIONS`) before enabling the rest.
- Add tokens for the new region(s) to `.env` and the production env.
- Switch `DATOCMS_ENVIRONMENT` back to `main` only after the model migration has been applied there too
  (run `DATOCMS_ENVIRONMENT=main pnpm run migrateinvoiceamount`).