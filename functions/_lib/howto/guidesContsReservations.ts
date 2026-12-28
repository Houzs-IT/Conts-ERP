import type { HowToGuide } from './types';

export const GUIDES: HowToGuide[] = [
  {
    id: 'create-reservation',
    title: 'Create a reservation (direct guest, missed channel reservation or owner stay)',
    keywords: [
      'create reservation', 'new reservation', 'add reservation', 'direct reservation', 'walk in', 'owner stay', 'book a unit',
      'booking', 'new booking', // vocab-ok: words staff type when they ask, matched as search keywords only
      '订房', '新订单', '新增订单', '新增一个订单', '开订单', '直接订房', '业主自住',
      'tempahan baru', 'buat tempahan', 'tambah tempahan',
    ],
    module: 'Reservations',
    companies: ['conts'],
    purpose:
      'Record a reservation that did not come in from a channel by itself: a direct guest, a channel reservation that failed to arrive, or an owner staying in their own unit. The dates are held on the calendar and blocked on every channel the unit is listed on.',
    prerequisites: [
      'The unit exists under UNITS > Units and is a rental unit (showrooms and warehouses take no reservations).',
      'The dates are free: the system refuses a reservation that overlaps another reservation of the same unit.',
      'For a direct guest: the guest name, and ideally a phone number or email.',
    ],
    who: 'Reservations / front-desk staff and operations.',
    permission: ['POST /api/reservations'],
    page: '/reservations/bookings',
    sidebar: 'RESERVATIONS > Reservations',
    steps: [
      {
        do: 'Open RESERVATIONS > Reservations and click "Create reservation" at the top right.',
        highlight: 'Create reservation',
        then: 'The "Create reservation" window opens.',
      },
      {
        do: 'Choose what kind of stay it is under "What is this", then pick the unit.',
        fields: [
          {
            label: 'What is this',
            required: true,
            value: '"Direct" for a guest who pays us; "From a channel" for an Airbnb, Booking.com or Agoda reservation that did not arrive by itself; "Owner stay" when the owner (or someone they send) stays free.',
            example: "'Direct'",
          },
          {
            label: 'Unit',
            required: true,
            value: 'Type the building or unit number and pick it. Nothing is chosen for you, so pick carefully: a wrong unit blocks the wrong dates.',
            example: "'Vertica A-12-03'",
          },
        ],
      },
      {
        do: 'For "From a channel" only: pick the channel and type its reference.',
        fields: [
          { label: 'Channel', required: true, value: 'Airbnb, Booking.com or Agoda.', example: "'Booking.com'" },
          {
            label: 'Channel reference',
            required: false,
            value: "The reservation code from the channel's own email. It becomes the reservation number; without it the system gives the next number.",
            example: "'HMF4323EHS'",
          },
        ],
      },
      {
        do: 'Type the guest details, the dates and the money.',
        fields: [
          {
            label: 'Guest name',
            required: true,
            value: 'Full name. For an owner stay the box is "Who is staying (optional)" and defaults to the owner.',
            example: "'Jane Tan'",
          },
          {
            label: 'Phone',
            required: false,
            value: 'A valid phone number with country code; an existing guest with the same phone or email is reused.',
            example: "'+60 12-345 6789'",
          },
          { label: 'Email', required: false, value: 'The guest email.', example: "'jane@example.com'" },
          {
            label: 'Stay',
            required: true,
            value: 'Check-in and checkout dates. Checkout must be after check-in (at least one night).',
            example: "'2026-12-05 to 2026-12-08'",
          },
          {
            label: 'Check-in from',
            required: false,
            value: 'HH:MM, default 15:00. Earlier for an early check-in.',
            example: "'15:00'",
          },
          { label: 'Checkout by', required: false, value: 'HH:MM, default 11:00. Later for a late checkout.', example: "'11:00'" },
          {
            label: 'Guests',
            required: true,
            value: 'Number of guests, 1 to 16.',
            example: "'2'",
          },
          {
            label: 'Guest total for the stay (RM)',
            required: false,
            value: 'What the guest pays for the whole stay, in RM with two decimals. Not shown for an owner stay (it earns nothing).',
            example: "'780.00'",
          },
          { label: 'Notes (optional)', required: false, value: 'Up to 2000 characters, kept as staff notes on the reservation.', example: "'Arrives late, around 21:00'" },
        ],
      },
      {
        do: 'Click "Create reservation" (for an owner stay the button is "Save owner stay").',
        highlight: 'Create reservation',
        check: 'The unit, the dates and the guest total are right. The button stays disabled until a unit, a guest name (not for an owner stay), valid dates and the number of guests are filled.',
        then: 'A toast says Reservation <number> created. and the reservation opens in its drawer. The dates show on the calendar, a cleaning job is planned for the checkout, and the dates are blocked on the channels the unit is listed on.',
      },
    ],
    checkBefore: [
      'The right unit (building and unit number), not a showroom or warehouse.',
      'Check-in and checkout dates, and the times if the guest arrives early or leaves late.',
      'The guest total is for the whole stay, not per night.',
    ],
    result:
      'A confirmed reservation in RESERVATIONS > Reservations and on RESERVATIONS > Calendar, with a cleaning job planned on the checkout day. A direct reservation counts in income for its months at once; an owner stay holds the nights and earns nothing.',
    warnings: [
      'The dates are blocked on Airbnb, Booking.com and Agoda for that unit straight away.',
      'An overlapping reservation on the same unit is refused with (Blocked. This unit already has <guest> on those dates.)',
      'If the month is already locked for owner statements, a notice says so: the income lands in a locked month and finance must know.',
    ],
    undo:
      'Open the reservation and use "Change dates" to move it, or "Cancel reservation" (a reason is required) to release the dates. Reinstating a cancelled reservation is management only.',
    commonMistakes: [
      { mistake: 'Typing a channel reservation in as "Direct".', fix: 'Choose "From a channel" and type the "Channel reference", so it is not counted as our own guest and its money is the channel\'s.' },
      { mistake: 'Entering the nightly price in "Guest total for the stay (RM)".', fix: 'Type the total for all nights; "Change dates" on the reservation can correct it while it is not yet past.' },
      { mistake: 'Picking the wrong unit from a similar number.', fix: 'Cancel the reservation (with the reason "wrong unit") and create it again on the right unit.' },
    ],
    workedExample:
      "Direct guest 'Jane Tan', 2 guests, 5 to 8 December in 'Vertica A-12-03' for RM 780.00: Create reservation > What is this 'Direct' > unit 'Vertica A-12-03' > Guest name 'Jane Tan' > Phone '+60 12-345 6789' > Stay 5 Dec to 8 Dec > Guests 2 > Guest total 780.00 > Create reservation.",
    related: ['record-guest-payment', 'check-in-check-out', 'change-or-cancel-reservation', 'block-dates-calendar'],
    nextStep: 'When the guest pays, record the payment and issue the receipt (record-guest-payment).',
    contact: 'Reservations lead / operations manager.',
    variants: [
      {
        case: 'Owner stay',
        differences: [
          'Pick "Owner stay"; the name box becomes "Who is staying (optional)" and there is no guest total.',
          'The button is "Save owner stay". Owner stays show on the calendar and the unit page, not in the Reservations list.',
        ],
      },
      {
        case: 'Many reservations at once',
        differences: ['"Import" on the Reservations list reads a CSV with the columns unit, guest, channel, checkin, checkout (optional: guests, rate, phone, reference) and shows the rows before importing.'],
      },
    ],
  },

  {
    id: 'check-in-check-out',
    title: 'Check a guest in and out (Guest arrived / Guest left)',
    keywords: [
      'check in', 'check-in', 'check out', 'checkout', 'guest arrived', 'guest left', 'mark guest out', 'currently hosting',
      '入住', '退房', '客人到了', '客人走了', '办理入住',
      'daftar masuk', 'daftar keluar', 'tetamu keluar',
    ],
    module: 'Operations',
    companies: ['conts'],
    purpose:
      'Tell the system the guest is in the unit (it shows "Currently hosting") and, on the last day, that the guest has left so the cleaners see the unit is ready to clean.',
    prerequisites: [
      'A confirmed reservation checking in (or out) today.',
      'Check-in can be marked only from the check-in day until the day before checkout.',
    ],
    who: 'Front desk, operations and the cleaning team lead.',
    permission: ['PATCH /api/reservations/x'],
    permissionAny: ['POST /api/housekeeping/guest-left'], // vocab-ok: an API path, not a word on screen
    page: '/operations/today',
    sidebar: 'OPERATIONS > Today',
    steps: [
      {
        do: 'Open OPERATIONS > Today. Keep "Today" selected at the top (not "Tomorrow").',
        then: 'You see the "Check-ins" and "Checkouts" panels for today, each unit with its guest and time.',
      },
      {
        do: 'When a guest arrives, find them under "Check-ins" and click "Guest arrived".',
        highlight: 'Guest arrived',
        check: 'The button shows only today, for a confirmed reservation (not an owner stay). If the unit badge says cleaning is not finished, check the unit before handing over the keys.',
        then: 'Toast <unit>: guest checked in. The line shows "Currently hosting" and the time the guest arrived.',
      },
      {
        do: 'If the guest comes early or late, click "Change check-in time" on their line, set the time and click "Save time".',
        highlight: 'Change check-in time',
      },
      {
        do: 'When the guest leaves, find them under "Checkouts" and click "Guest left".',
        highlight: 'Guest left',
        check: 'Only on the checkout day; before that the system refuses (This guest checks out on ...).',
        then: 'Toast <unit>: guest out. The cleaning job for that unit shows ready to clean on OPERATIONS > Cleaning.',
      },
    ],
    checkBefore: ['It is the right unit and guest (two units in the same building can have similar numbers).', 'For "Guest left": the guest really has gone and returned the keys.'],
    result:
      'Check-in: the reservation moves to Checked in ("Currently hosting"). Guest left: the cleaning job for the checkout is marked guest out, so the cleaners can start; the reservation itself is checked out from its drawer ("Check out").',
    warnings: [
      'Undoing a check-in or a checkout is management only, and only on the same day.',
      'Marking a guest out too early sends a cleaner into an occupied unit.',
    ],
    undo:
      'Guest left marked by mistake: on OPERATIONS > Cleaning the office can undo it while the cleaning job is not finished. Check-in by mistake: management can use "Undo check-in" in the reservation drawer on the same day.',
    deadlines: 'Check-in can be marked from the check-in day; Guest left only on the checkout day.',
    commonMistakes: [
      { mistake: 'Looking for "Guest arrived" on tomorrow\'s list.', fix: 'Switch the day back to "Today": check-ins are marked only on the day.' },
      { mistake: 'A guest left a day early and "Guest left" is refused.', fix: "Change the reservation's dates first (\"Change dates\" in the drawer), then mark them out." },
    ],
    workedExample:
      "Jane Tan arrives at 14:10 at 'Vertica A-12-03': Today > Check-ins > A-12-03 > Guest arrived. On 8 December she leaves at 10:30: Today > Checkouts > A-12-03 > Guest left; Cleaning shows A-12-03 ready to clean.",
    related: ['create-reservation', 'assign-cleaning-job', 'change-or-cancel-reservation'],
    nextStep: 'The cleaning team does the cleaning job (assign-cleaning-job).',
    contact: 'Operations manager.',
  },

  {
    id: 'late-checkout',
    title: 'Let a guest check out late for a fee',
    keywords: [
      'late checkout', 'late check out', 'check out late', 'checkout late', 'extend checkout time', 'later checkout', 'leave later',
      '晚退房', '晚点退房', '晚一点退房', '延迟退房', '延后退房', '迟退房', '推迟退房',
      'lewat daftar keluar', 'lewat checkout', 'daftar keluar lewat', 'keluar lewat',
    ],
    module: 'Reservations',
    companies: ['conts'],
    purpose: 'Record that a guest asked to leave later than the checkout time and what they pay for it, then move the checkout time once they have paid.',
    prerequisites: ['An upcoming or current guest reservation (not a block or an owner stay).', 'The new time and the price agreed with the guest.'],
    who: 'Front desk and operations record the request; whoever records payments marks it paid.',
    permission: ['POST /api/reservations/x/late-checkout'],
    page: '/reservations/bookings',
    sidebar: 'RESERVATIONS > Reservations',
    steps: [
      { do: 'Open RESERVATIONS > Reservations and click the reservation. The same button is on the unit\'s cleaning job.', then: 'The reservation opens at the side.' },
      {
        do: 'Click "Request late checkout", fill in the time and the price, and click "Request late checkout" again.',
        highlight: 'Request late checkout',
        fields: [
          { label: 'New checkout time', required: true, value: 'Later than the checkout time now, and before the next guest checks in that day.', example: "'14:00'" },
          { label: 'Price (RM)', required: true, value: 'What the guest pays for it, above zero.', example: "'50.00'" },
          { label: 'Remark (optional)', required: false, value: 'Who asked and how.', example: "'Asked by WhatsApp'" },
        ],
        // functions/api/reservations/[id]/late-checkout/index.ts: the time changes when the request is marked paid (./paid)
        then: 'The reservation shows the request waiting for payment. The checkout time has NOT moved yet. Cleaning already waits until the later time.',
      },
      {
        do: 'When the guest has paid, click "Guest paid", fill in the payment and click "Record and change checkout".',
        highlight: 'Guest paid',
        fields: [
          { label: 'Received on', required: true, value: 'The day the money came in, not in the future.', example: "'2026-12-08'" },
          { label: 'Method', required: true, value: 'How they paid.', example: "'Cash'" },
          { label: 'Reference (optional)', required: false, value: 'Bank or receipt reference.', example: "'MBB 8841'" },
        ],
        check: 'The money really arrived. Only people who record payments can click it.',
        then: 'The checkout time moves to the new time.',
      },
    ],
    checkBefore: ['No other guest checks in to the unit before the new time that day.', 'It is the right guest and unit.'],
    result: 'Before payment: a request on the reservation, checkout time unchanged. After payment: the new checkout time on the reservation.',
    warnings: [
      'The checkout time does not move when the request is recorded, only when it is marked paid.',
      "The fee is company income: it is not added to the reservation's money or the owner statement.",
      'Nothing is sent to the guest. Tell them yourself.',
    ],
    undo: 'Before payment: "Cancel request" on the reservation; nothing was charged. To change the time or price, cancel it and request again. After payment: ask a manager.',
    deadlines: 'Not possible once the reservation is checked out, cancelled or a no-show.',
    commonMistakes: [
      { mistake: 'Telling the guest it is confirmed as soon as the request is saved.', fix: 'The time changes only after "Guest paid".' },
      { mistake: 'Using it for an extra night.', fix: 'An extra night is a date change: use "Change dates" on the reservation.' },
    ],
    workedExample: "Jane Tan at 'Vertica A-12-03' asks to leave at 14:00 instead of 11:00 for RM 50: open her reservation > Request late checkout > 14:00, 50.00. She transfers RM 50: Guest paid > Record and change checkout. Checkout now shows 14:00.",
    related: ['check-in-check-out', 'change-or-cancel-reservation', 'record-guest-payment'],
    contact: 'Operations manager.',
  },

  // ───────────────────────────────────────────────────────────────────────────
  {
    id: 'record-guest-payment',
    title: 'Record a guest payment or host payout and issue the receipt',
    keywords: [
      'record payment', 'guest paid', 'payment received', 'receipt', 'issue receipt', 'official receipt', 'guest invoice', 'refund guest', 'host payout received',
      '收款', '客人付款', '开收据', '收据', '发票', '退款',
      'rekod bayaran', 'resit', 'bayaran tetamu',
     '付了钱', '付钱'],
    module: 'Reservations',
    companies: ['conts'],
    purpose:
      "Record money received for a reservation (from a direct guest, or the channel's host payout), so the balance due is right, and issue the guest an official receipt or invoice.",
    prerequisites: [
      'The reservation exists (not a block or an owner stay: those take no payments).',
      'You have Finance access at edit level: recording payments and issuing receipts is finance work.',
    ],
    who: 'Finance staff.',
    permission: ['POST /api/reservations/x/payments'],
    page: '/reservations/bookings',
    sidebar: 'RESERVATIONS > Reservations',
    steps: [
      {
        do: 'Open RESERVATIONS > Reservations, search the guest name, phone or reference, and click the reservation to open its drawer.',
        then: 'The drawer shows "Guest paid" or "Host payout" with "Payments", "Received earlier" and "Balance due".',
      },
      {
        do: 'Click "Record payment".',
        highlight: 'Record payment',
        fields: [
          {
            label: 'What is this',
            required: true,
            value: '"From the guest" for a direct guest\'s money, "Host payout" for what Airbnb / Booking.com / Agoda paid us, "Refund" for money given back.',
            example: "'From the guest'",
          },
          {
            label: 'Amount (RM)',
            required: true,
            value: 'Pre-filled with what is still outstanding. At least 0.01; a refund can be at most what was received.',
            example: "'780.00'",
          },
          { label: 'Received on', required: true, value: 'The date the money arrived; not in the future. For a refund the box is "Refunded on".', example: "'2026-12-05'" },
          { label: 'Method', required: true, value: 'How it was paid, e.g. bank transfer or cash.', example: "'Bank transfer'" },
          { label: 'Reference (optional)', required: false, value: 'Bank or receipt reference.', example: "'MBB 0412 7781'" },
          { label: 'Note (optional)', required: false, value: 'e.g. deposit or balance at check-in.', example: "'Balance at check-in'" },
        ],
        check: 'The amount and date match the bank statement.',
        then: 'Toast Payment of RM ... recorded. with what is still outstanding. The payment is listed under "Payments".',
      },
      {
        do: 'Under "Documents" click "Issue receipt" on that payment (one receipt per payment), or "Issue invoice" for an invoice of the stay.',
        highlight: 'Issue receipt',
        check: 'Receipts are for payments "From the guest" only; a host payout has no receipt.',
        then: 'Toast Receipt <number> issued. Click "View" to print it or save it as PDF and send it to the guest.',
      },
    ],
    checkBefore: ['Right reservation (guest name and dates).', 'Amount, date and method match the money that really arrived.'],
    result:
      'The payment shows in the reservation drawer and the balance due drops; the receipt or invoice gets the next number and appears under "Documents".',
    warnings: [
      'When approval rules are on, a refund is not recorded at once: it waits for a second person on FINANCE > Approvals, and you must give the reason.',
      'A voided receipt or invoice keeps its number, struck through; the number is never issued again.',
      'If the month is already locked for owner statements, a notice says the payment lands in a locked month.',
    ],
    undo:
      'Wrong document: "Void" it with a reason, then issue a new one. Wrong payment: void its receipt first, then remove the payment with "Remove this payment" (Finance edit). Payment lines that came from the owner workbook cannot be removed here.',
    approvals: 'Refunds need a second person\'s approval when Settings > Approval rules says money going out waits for approval.',
    commonMistakes: [
      { mistake: 'Recording an Airbnb payout as "From the guest".', fix: 'Remove the payment and record it again as "Host payout".' },
      { mistake: 'Trying to remove a payment that has a receipt.', fix: 'Void the receipt first ("Void" > reason > "Void document"), then remove the payment.' },
    ],
    workedExample:
      "Jane Tan paid RM 780.00 by bank transfer on 5 December: open her reservation > Record payment > From the guest > Amount 780.00 > Received on 2026-12-05 > Method Bank transfer > Reference 'MBB 0412 7781' > Record payment > Issue receipt > View > print.",
    related: ['create-reservation', 'owner-statement-generate'],
    contact: 'Finance lead.',
  },

  {
    id: 'change-or-cancel-reservation',
    title: 'Change the dates of a reservation or cancel it',
    keywords: [
      'change dates', 'extend stay', 'move reservation', 'cancel reservation', 'no show', 'shorten stay', 'reinstate',
      '改日期', '延长', '取消订单', '取消订房', '没来',
      'tukar tarikh', 'batal tempahan',
     'cancel'],
    module: 'Reservations',
    companies: ['conts'],
    purpose: 'Move or extend a direct reservation, or cancel one (or mark a no-show) so the dates are free again.',
    prerequisites: [
      'Dates of a channel reservation (Airbnb, Booking.com, Agoda) are changed on the channel; they come back by themselves.',
      'Past, cancelled and no-show reservations cannot change dates.',
    ],
    who: 'Reservations staff and operations.',
    permission: ['PATCH /api/reservations/x/dates'],
    page: '/reservations/bookings',
    sidebar: 'RESERVATIONS > Reservations',
    steps: [
      { do: 'Open RESERVATIONS > Reservations and click the reservation.', then: 'The reservation drawer opens.' },
      {
        do: 'To move it: click "Change dates", pick the "New dates" and check the "Guest total (RM)", then click "Save new dates".',
        highlight: 'Change dates',
        fields: [
          { label: 'New dates', required: true, value: 'Check-in and checkout; checkout after check-in. Once the guest is in, only the "Checkout" date can change.', example: "'2026-12-05 to 2026-12-10'" },
          { label: 'Guest total (RM)', required: true, value: 'Stays the same unless you change it; zero or more. A channel sets its own price.', example: "'1,300.00'" },
        ],
        check: 'If an invoice was issued, the window warns that saving voids it and issues a new invoice for the new dates.',
        then: 'The new dates are checked against the other reservations of the unit and saved; the guest is not messaged.',
      },
      {
        do: 'To cancel: click "Cancel reservation", type the reason and confirm.',
        highlight: 'Cancel reservation',
        check: 'A guest who is already in cannot be cancelled; check them out instead.',
        then: 'The reservation shows Cancelled and its dates are free again on the calendar and the channels.',
      },
    ],
    checkBefore: ['The right reservation.', 'For a cancellation: whether the guest is owed a refund (record it with record-guest-payment).'],
    result: 'Dates moved (cleaning job and channel blocks follow), or the reservation is cancelled and the dates released.',
    warnings: [
      'Cancelling releases the dates on every channel straight away.',
      'Only management can reinstate a cancelled or no-show reservation, and only before its dates have passed.',
    ],
    undo: 'Dates: change them again. Cancellation: ask management to use "Reinstate reservation" in the drawer (holds the dates again if they are still free).',
    commonMistakes: [
      { mistake: 'Trying to change the dates of an Airbnb reservation here.', fix: 'Change it on Airbnb; the change comes back to the ERP by itself.' },
      { mistake: 'Cancelling a guest who has already arrived.', fix: 'Use "Check out" in the drawer, or shorten the stay with "Change dates".' },
    ],
    workedExample: "Jane Tan extends 2 nights: open her reservation > Change dates > New dates 5 Dec to 10 Dec > Guest total 1,300.00 > Save new dates.",
    related: ['create-reservation', 'record-guest-payment', 'block-dates-calendar'],
    contact: 'Reservations lead.',
  },
];
