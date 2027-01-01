# The maintenance switch

One switch per system, in the IT Hub (support.houzscentury.com). The Conts is `CONTS`; the staging copy is `CONTS-TEST`. The website, the field staff pages, the guest and owner pages, the supply chain engine and the timer worker all ask the hub the same question, so they close and open together. Nothing here turns it on.

## What happens

- **Days ahead**: a line for signed-in staff, when the hub says to announce it.
- **Last 15 minutes**: a strip with the minutes left.
- **At the time**: a full cover. What was typed stays on the page behind it. The servers refuse 90 seconds later (503, `SYSTEM_UPGRADE`), and timers stop at once.
- **Opening**: open pages open again by themselves. A refused read is asked again; a refused save is never sent again.

If the hub does not answer, the system stays as it is: open stays open, closed stays closed.

## What comes in from outside

| What | During maintenance |
|---|---|
| Channex (Airbnb, Booking.com, Agoda): bookings, guest messages, reviews | The call is taken and noted without any personal data. Bookings wait in Channex's feed until we acknowledge them; messages and reviews are read from its lists. Both are fetched after the opening. |
| HostPlatform | Refused. It calls again (up to 5 times, 30 minutes apart), and our own timer reads on from its last good run, less one hour, whatever the length of the closing. |
| Received email (Mail Center, in the engine) | Kept encrypted, and put in after the opening, in order, with the time it arrived. |
| Clock-ins of field staff | Refused, and noted (who and when). HR gets a notice to correct the times. |
| Guest booking a meeting room (`/book/...`) | Stays open: the rooms and bookings are in the IT Hub. |
| Timers | Each missed timer runs once after the opening. |

Not kept, refused: sign-in questions from Houzs Connect, the AI connectors, customer and driver links of the engine, and quotation requests sent to the engine.

Prices and closed dates are not sent to the booking sites while closed, so a night sold on one site stays on sale on the others until the opening. Keep a closing short.

## Settings

| Setting | Where | Value |
|---|---|---|
| `SYSTEM_UPGRADE_CODE` | in the four wrangler files | `CONTS` / `CONTS-TEST` |
| `SYSTEM_UPGRADE_HOLD_KEYS` | secret, engine only (live and staging) | `1:` and 32 random bytes in base64. The deploy workflows make it by themselves when the Worker has none (`scripts/maintenance-key.mjs`). To change it, add `,2:...` and keep the old one until nothing is held. |
| `SYSTEM_UPGRADE_FORCE_OPEN_UNTIL` | empty | A time at most 24 hours ahead. Opens that server whatever the hub says. Set it on the website, the engine and the timer worker. |

`GET /api/system-upgrade?detail=1`, on the website and on the engine, says whether that server is ready, what is missing, and how much is held. Kept things are in the file stores under `system-upgrade/<code>/`: `held/`, and `failed/` after five tries (tried again every hour, never thrown away).

## Code

`engine/backend/src/conts/system-upgrade/` (the switch, the door, the box), `functions/_lib/systemUpgrade*.ts` (the website and the timers), `functions/_lib/engineFetch.ts` (every call to the engine goes through it, so that a tester gets through), `engine/frontend/src/conts/system-upgrade/` (the notices, for both apps). A new call from outside must be added to the table above and to one of the two doors. Tests: `engine/backend/tests/systemUpgradeDoor.test.ts`, `view.test.ts` beside the notices, `scripts/api-checks/maintenance-switch.mjs`.
