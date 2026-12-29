# UI standards (Property OS)

How every screen in `src/` looks and behaves the same way, the shared pieces to use, and the checks that keep it so.
Run `npm run check` before a pull request; CI (`.github/workflows/ci.yml`) runs it with the typecheck and build on
every pull request.

## 1. Status: one vocabulary, one pill

- Every status word and colour lives in `src/lib/status.ts` (`STATUS_VOCAB`), one map per entity: `booking`,
  `readiness`, `task`, `maintenance`, `cleaning`, `statement`, `payout`, `owner`, `user`, `unit`, `contract`,
  `integration`, `sync`, `automation`, `review`, `condition`, `expense_category`, `calendar`, and the supply chain
  documents (`purchase_order`, `sales_invoice`, ...).
- Stored values never change. Only what people read is decided here. A value missing from a map still reads as words
  ("In transit"), never as the raw code (`IN_TRANSIT`, `checked_in`).
- Show a status with `<StatusBadge entity="booking" value={b.state} />`. A one-off flag that is not a stored status uses
  `<StatusBadge tone="danger" label="Missing ID" />`. A dot beside words: `<StatusDot entity="readiness" value={r} />`.
- Change a status with `<StatusMenu entity value options onPick />` (the booking drawer's menu). Filter by status with
  `<StatusFilterMenu entity off onChange />` (the calendar's Status filter).
- In text (filters, exports, toasts) use `statusLabel(entity, value)`.

## 2. Colour: meaning, not paint

- Tones: `success`, `warning`, `danger`, `info`, `neutral`, `accent` (gold, identity only, never a warning).
- Utilities: `text-{tone}` (readable text colour), `bg-{tone}-bg` (the tint behind it), `border-{tone}-line` /
  `bg-{tone}-line` (dots, borders, fills). Defined once in `src/styles/tokens.css` (`@theme inline`).
- Surfaces and ink keep their names: `bg-card`, `bg-page`, `bg-muted`, `text-ink`, `text-muted-ink`, `border-line`.
- Banned in `src/`: raw hex (`#A8352F`), Tailwind palette shades (`text-red-600`), and status variables pasted into
  arbitrary classes (`text-[var(--color-critical-fg)]`).
- Fixed 10 Oct 2026: `text-critical` / `text-success` used to render the pale tint, because the root `tokens.css`
  defines `--color-critical` etc. as the tint and won over Tailwind's theme. The inline theme block carries the value
  itself, so the utilities are now right everywhere.

## 3. Confirming an action

- One dialog: `ConfirmDialog` (`src/components/ConfirmDialog.tsx`). Say what happens to what, and how to undo it.
- Destructive and money actions (delete, cancel, remove a payment, mark paid, hold) use `danger: true`.
- When the reason must be kept (cancel a booking, remove a block), ask for it with `reason: { placeholder }`; the
  dialog will not go ahead without it and hands it to `onConfirm(reason)` for the audit log.
- From a handler: `const [dialog, ask] = useConfirm(); if (await ask({ ... }) === null) return;` and render `{dialog}`.
- A button that asks first: `<ConfirmButton confirm={{ title, confirmLabel }} onConfirm={remove}>Delete</ConfirmButton>`.
- Never `window.confirm`, `alert` or `prompt`.

## 4. Dates, money, numbers, phones

- Only through `src/lib/format.ts`: `date` (2026/09/16, year-first numeric, owner 3 Nov 2026), `dateShort` (09/16), `dateRange`, `time` (14:06), `dateTime`,
  `weekdayDate` (Sat 10/10), `dateTimeShort`, `monthLabel`, `relative`, `rm` (RM 1,250.00), `rmShort`, `rmRange`,
  `amount` (number only, under an RM heading), `count` (4,290), `plural`.
- Phones: `phone(raw)` shows `+60 18-980 0069`, `+65 9123 4567`, `+62 812 3456 7890`, `+63 917 123 4567`, otherwise
  `+<code> <rest>`. Guests' phones are stored as bare digits (`60189800069`) and stay that way. On screen use
  `<PhoneText value={...} />`: tap to call, and a WhatsApp link beside it.

## 5. Errors people can read

- `src/lib/api.ts` turns every failure into one sentence: the server's own message when it is written for people,
  otherwise a plain fallback by error code. Status numbers, SQL, stack traces and platform pages never reach the screen.
- In a `catch`, show `errorMessage(e, 'fallback')`, never `e.message`.
- On the server, an endpoint that throws is caught in `functions/api/_middleware.ts` and answered as
  `INTERNAL` with a plain sentence; the details go to the log.

## 6. Language

- All UI text English. No emoji anywhere (icons are lucide). No Chinese characters in `src/`: the owner workbook's
  sheet and column names live in `functions/_lib/hostplatformImport.ts` and are never shown.

## 7. Server rules

- Every `functions/api/**` handler calls `requireSession` first (directly or through a `_lib` gate such as
  `linkedUnitFor`). Public endpoints are allow-listed with their reason in `scripts/checks/require-session.mjs`.
- Every handler that changes data writes `audit()` (directly or through the `_lib` function it calls). Exceptions are
  allow-listed with their reason in `scripts/checks/require-audit.mjs`.

## 8. Conts DS v2 (Nov 2026 redesign, phase 1: tokens and shared components)

- Tokens: green-tinted neutrals, a darker canvas (`bg-page`) behind white cards with `--shadow-card`, the black slab,
  champagne gold, and Conts green `--color-primary` for the one primary button (`bg-primary`, `text-primary`). Radii
  10px controls, 14px cards, 16px dialogs. Light in `tokens.css` and `src/styles/tokens.css`; dark in
  `src/styles/theme-dark.css`. Component classes (`ds-*`) live in `src/styles/components.css`.
- `PageHeader` shows a gold eyebrow (the menu group, or `eyebrow="..."`, or `eyebrow={false}`); below 900px its plain
  secondary `Button`s fold into one More menu (`HeaderActions`).
- A menu entry marked `tabs` in `navigation.ts` (Unit report, Units, Owners, Settings) is one row in the menu; its
  screens show as sub-tabs above the page (`SubNav`, drawn by AppShell, `.ds-subnav`). Each tab keeps its own address
  and permission area; pages do not draw this bar themselves. The phone tab bar is the person's four main screens + Menu.
- `StatTile hero` leads its row and spans it on a phone. `Segmented` is a white track with the chosen option on black.
  `TabBar` and `DrawerTabs` have the gold underline. `DataTable` rows are about 40px with an uppercase sticky header.
- `Modal size="sm|md|lg"`, `eyebrow`, `aside`, `footNote`; a bottom sheet at 640px and under. `Drawer size="md|lg|xl"`,
  full screen on a phone.
- Form kit: `FormSection title hint`, `StayRange` (check-in to checkout with the night count, `components/inputs`),
  `ChoiceChips` (six options or fewer, channel logos), `Stepper`. Read-outs: `KeyFacts` (no orphan cell),
  `MoneyLines` (sen always, deductions in red, the total in green). `Switch` is the one on/off control.
- Phase 2: `ListToolbar` (`components/ListToolbar.tsx`) is the one toolbar above a list or report that is not a
  `DataTable`: search, a Filters popover whose choices carry counts, a date button with presets, removable chips with
  Clear all, and an optional second row for the page's one either/or switch. Its panels are bottom sheets at 640px and under.

## 9. Phone

- A list card carries four facts (who or what, the amount, the state, the date that matters); the rest sit under
  "Show all details". A bare date or figure is written with its column's name.
- Extra filters wait behind one button that says how many are on; search stays visible.
- The first screen answers why the person opened it: the owner sees the payout, Today shows who arrives and leaves.
- No hint that says what a row or button plainly does. Screen code has no look-behind patterns (old iPhones).

## 10. Boxes, rows and headings (Reviews first)

Reviews follows these today through `.reviews-page` and `src/pages/reviews/reviewUi.tsx`. Other pages move over one at a time.

- Headings: a section is an h2 at 15px (`text-heading`), a card is an h3 at 13px (`text-copy font-semibold`). Small uppercase
  labels are `Eyebrow`, one letter spacing (0.12em).
- Padding: a card is 20px, 16px on a phone. Rows inside it start on the same left edge as its heading.
- Borders: one grey `line` border and `--shadow-card` round the card, `line-soft` for everything inside it. No box in a box.
- Buttons and fields: 36px, 44px on a phone.
- Number boxes: `ReviewTile`. The colour goes on the number, never on the box.
- Filled means a fact (`StatusBadge`). Outlined means you can press it (a filter); the chosen one is black.
- A chevron on the left opens the row here, and the open row turns `muted`. A chevron on the right goes to another view.
- Links inside text are underlined. Keyboard focus is one `gold-ink` ring.
- The sparkle icon means cleaning and nothing else.
- Say it in words when an icon could be read two ways: "Liked" and "Disliked", not a plus and a minus.

## The checks

| Check (`scripts/checks/`) | Fails on |
| --- | --- |
| `formatting.mjs` | `toLocaleDateString` / `toLocaleString` / `Intl.*Format` / hand-built `RM ...` outside `format.ts` |
| `colours.mjs` | raw hex, palette shades, `[var(--color-success...)]` classes |
| `no-browser-dialogs.mjs` | `window.confirm`, `alert`, `prompt` |
| `english-only.mjs` | Chinese / Japanese / Korean characters in `src/`; emoji in `src/` or `functions/` |
| `status-pills.mjs` | private `StatusPill` / `Pill`, `<Badge>`, local status maps, rounded pills tinted by hand |
| `require-session.mjs` | an API handler that never checks the session |
| `require-audit.mjs` | a POST / PUT / PATCH / DELETE handler that never writes the audit log |
| `shared-paths.mjs` | an engine file imported by Property OS that CI or a deploy workflow does not watch |
| `engine-palette.mjs` | an engine status colour in `engine/frontend/conts/palette.mjs` that differs from `tokens.json` |
| `plain-errors.mjs` | an engine error message that names a code field, or an engine screen that pastes a raw error (excuse with `plain-errors-ok: <reason>`; `--counts` prints the allowed leftovers) |

Each check first runs its matcher on a planted bad sample and a good sample, and fails if the bad one is not caught,
so a broken pattern cannot report a clean codebase. Allow-lists are short and every entry states its reason; fix the
code instead of adding to them. Run one check alone with `node scripts/checks/<name>.mjs`.
