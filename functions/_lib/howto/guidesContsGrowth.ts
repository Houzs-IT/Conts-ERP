/**
 * howto/guidesContsGrowth.ts: process help for pricing, guest reviews, Mail Center and staff claims. Written from:
 *   src/pages/PricingPage.tsx + src/pages/pricing/{UnitPrices,BatchEdit,types}.tsx (Unit prices, channel price rules)
 *   src/pages/ReviewsPage.tsx + src/pages/reviews/GuestReviews.tsx (Review guests on Airbnb)
 *   engine/frontend/src/pages/MailCenter/{Inbox,Thread,Compose}.tsx (Mail Center, an engine screen inside the ERP)
 *   src/pages/MyClaimsPage.tsx (My claims: Hand in)
 * and the handlers (functions/api/rates, reviews/guest-reviews/*, claims proxy to the engine). Mail Center and My
 * claims are the same screens for The Conts and Dream Crafter, so those two guides carry both companies.
 */
import type { HowToGuide } from './types';

export const GUIDES: HowToGuide[] = [
  // ───────────────────────────────────────────────────────────────────────────
  {
    id: 'set-nightly-prices',
    title: "Set a unit's nightly, weekend and holiday prices",
    keywords: ['set price', 'nightly price', 'weekend price', 'holiday price', 'pricing', 'rate', 'change price', 'channel price', '定价', '改价格', '房价', '周末价', '假日价', 'harga', 'tukar harga', 'price'],
    module: 'Pricing',
    companies: ['conts'],
    purpose: 'Set what a unit sells for per night on the direct site and on each channel; the channels are updated by themselves.',
    prerequisites: ['The unit is a rental unit (showrooms and warehouses are not priced).', 'You have Full access on Pricing.'],
    who: 'Pricing manager.',
    // functions/api/rates/index.ts:31 — session.manage on Pricing (Full); :37 rental units only
    permission: ['PUT /api/rates', 'area:pricing:full'],
    page: '/performance/pricing',
    sidebar: 'GROWTH > Pricing',
    steps: [
      { do: 'Open GROWTH > Pricing, keep the "Unit prices" tab, and pick the unit ("Search units" or "Building").', highlight: 'Unit prices' },
      {
        do: 'In the "Prices per channel" table click the Direct price to change it and type the new amount.',
        fields: [
          // functions/api/rates/index.ts:43 — nightly above RM 0.00
          { label: 'Nightly price', required: true, value: 'Sun to Thu nights, above RM 0.00.', example: "'280.00'" },
          // functions/api/rates/index.ts:54 — weekend above 0 or empty (then the nightly price)
          { label: 'Weekend price', required: false, value: 'Fri and Sat nights, above RM 0.00, or empty to use the nightly price.', example: "'340.00'" },
          // functions/api/rates/index.ts:69
          { label: 'Holiday price', required: false, value: 'Public holidays, above RM 0.00, or empty to use the weekend or nightly price.', example: "'420.00'" },
        ],
        then: 'The price saves when you leave the box; the channels follow by their rule.',
      },
      {
        do: "To change how a channel follows the direct price, click that channel's rule and choose under \"How it is priced\", then \"Save\".",
        check: 'A percentage is 0 to 300%. "Fixed" gives the channel its own nightly, weekend and holiday price.',
      },
      { do: 'Many units at once: use the "Batch edit" tab, pick the units, "Add a change", then "Preview" and apply.', highlight: 'Batch edit' },
    ],
    checkBefore: ['The right unit.', 'The Holiday price is above the weekend price.'],
    result: 'New prices apply to nights without a custom Calendar price; channels are updated (failed updates show under "Failed updates").',
    warnings: ['Prices go to Airbnb, Booking.com and Agoda straight away.', 'A night with a custom price on the Calendar keeps it.'],
    undo: 'Type the old price back in the same box.',
    commonMistakes: [{ mistake: 'Changing the Airbnb price directly and expecting the direct price to follow.', fix: 'The direct price is the base; channels follow it unless their rule is "Fixed".' }],
    workedExample: "Raise 'Vertica A-12-03' to RM 280 a night and RM 340 at weekends: Pricing > Unit prices > A-12-03 > Direct Nightly price 280.00 > Weekend price 340.00.",
    related: ['block-dates-calendar', 'add-unit'],
    contact: 'Pricing manager / management.',
  },

  // ───────────────────────────────────────────────────────────────────────────
  {
    id: 'review-guest-airbnb',
    title: 'Review a guest on Airbnb after checkout',
    keywords: ['review guest', 'guest review', 'write a review', 'airbnb review', 'bad guest', 'reviews', '评价客人', '写评价', '给客人评价', '差评客人', 'ulasan tetamu'],
    module: 'Reviews',
    companies: ['conts'],
    purpose: "Write (or approve) The Conts' review of an Airbnb guest within Airbnb's review window, or hold a bad guest's review.",
    prerequisites: [
      // functions/api/reviews/guest-reviews/index.ts:52,55 — Airbnb only; window must be open
      'An Airbnb reservation whose review window is still open (only Airbnb lets hosts review guests).',
    ],
    who: 'Operations and management.',
    // functions/api/reviews/guest-reviews/index.ts:46 — operations and management
    permission: ['POST /api/reviews/guest-reviews'],
    page: '/performance/reviews',
    sidebar: 'GROWTH > Reviews',
    steps: [
      { do: 'Open GROWTH > Reviews and choose "Review guests".', highlight: 'Review guests' },
      {
        do: 'Find the guest\'s row (search guest, unit or reservation) and click "Write a review" ("Write" on a phone), or "Approve and send" when a rule already wrote it.',
        highlight: 'Write a review',
        fields: [
          { label: 'Public review', required: true, value: 'What other hosts see on Airbnb.', example: "'Jane left the unit spotless. Welcome back any time.'" },
          { label: 'Private note', required: false, value: 'Only the guest sees it.', example: "'Thank you for the kind note.'" },
        ],
        then: 'The review is sent to Airbnb through Channex.',
      },
      { do: 'For a problem guest open their row and click "Mark as Bad guest": their review is held and sent late. "Remove Bad guest" takes it back.', highlight: 'Mark as Bad guest' },
    ],
    checkBefore: ['The scores and wording are fair and factual.'],
    result: 'The review shows sent; on the Overview the guest\'s score is recorded.',
    warnings: ['A sent review cannot be changed: Airbnb publishes it.'],
    undo: 'Before it is sent: open the row, then "Edit" or "Drop review". After it is sent: not possible.',
    commonMistakes: [{ mistake: 'Waiting too long: the window closes.', fix: 'Review within Airbnb\'s window; "Auto rules" can write good reviews by themselves.' }],
    workedExample: "Jane Tan checked out yesterday: Reviews > Review guests > her reservation > Write a review > Public review 'Jane left the unit spotless.' > send.",
    related: ['check-in-check-out', 'reply-guest-review'],
    contact: 'Operations manager.',
  },
  // Drill, 26 Dec 2026: "how do I reply to a review" used to get the guide for reviewing a guest, a different job.
  {
    id: 'reply-guest-review',
    title: 'Reply to a review a guest left',
    keywords: ['reply review', 'respond review', 'answer review', 'bad review', '回复评价', '回评价', 'review 怎么回', '差评怎么回', 'balas ulasan', 'jawab ulasan'],
    module: 'Reviews',
    companies: ['conts'],
    purpose: 'Answer a guest\'s review in public, from the review itself.',
    prerequisites: ['A review with no reply yet: a reply that was posted cannot be written again from here.'],
    who: 'Operations and management.',
    // functions/api/reviews/[id]/reply.ts:16
    permission: ['POST /api/reviews/:id/reply'],
    page: '/performance/reviews?tab=all',
    sidebar: 'GROWTH > Reviews',
    steps: [
      { do: 'Open GROWTH > Reviews and choose "All reviews" (or "Bad reviews").', highlight: 'All reviews' },
      { do: 'Click the review\'s row to open it.', then: 'The full review opens under the row. Only one review is open at a time.' },
      {
        do: 'On the open review click "Respond" and write the reply, or click "Draft reply" for a suggestion to edit.',
        highlight: 'Respond',
        then: 'For a review from a channel the button reads Post to and the channel\'s name; otherwise it is "Save response".',
      },
      { do: 'When a bad review is dealt with, open its row under "Bad reviews" and click "Mark handled" ("Undo" takes it back).', highlight: 'Mark handled', page: '/performance/reviews?tab=bad' },
    ],
    checkBefore: ['The wording: everyone can read it. No guest details, no promise of money.'],
    result: 'The reply shows under the review.',
    warnings: ['If it says "Saved here, not posted to" a channel, guests do not see it yet: open the review\'s row and click "Retry".'],
    undo: 'Not possible here once it is posted.',
    commonMistakes: [{ mistake: 'Looking for the reply box under "Review guests".', fix: 'That tab is where The Conts reviews the guest. Replies are on the review itself.' }],
    workedExample: "Jane Tan wrote that the lift was slow: Reviews > All reviews > click her review's row > Respond > 'Thank you, Jane. We have told the building.' > post.",
    related: ['review-guest-airbnb'],
    contact: 'Operations manager.',
  },

  // ───────────────────────────────────────────────────────────────────────────
  {
    id: 'reply-mail-center',
    title: 'Reply to or send an email from Mail Center',
    keywords: ['mail center', 'email', 'reply email', 'send email', 'shared inbox', 'compose', '邮件', '回邮件', '发邮件', '邮箱', 'emel', 'balas emel'],
    module: 'Mail Center',
    companies: ['conts', 'dream_crafter'],
    purpose: "Answer emails in the company's shared mailboxes and send new ones, so every reply is kept with the conversation.",
    prerequisites: ['Mail Center access (Users and roles > Permissions, Mail).', 'A mailbox you may read and send from (set per mailbox under Mailboxes).'],
    who: 'Anyone given Mail Center access.',
    // engine/backend/src/conts/access.ts:132 — Mail at view gives mail_center.read; what each person reads and sends is set per mailbox
    permission: ['area:mail:view'],
    page: '/mail',
    sidebar: 'MAIL > Mail center',
    steps: [
      { do: 'Open MAIL > Mail center and click the email in the inbox.', then: 'The conversation opens on the right.' },
      { do: 'Click "Reply" at the top of the conversation.', highlight: 'Reply', then: 'The reply box opens under the conversation.' },
      { do: 'Type your answer (attach files if needed) and click "Send reply".', highlight: 'Send reply', check: 'The From mailbox and the recipient are right; "Reply all" fills Cc only when you click it.' },
      { do: 'To start a new email click the compose button ("Compose new email"), fill To, subject and text, then "Send".' },
    ],
    checkBefore: ['The right mailbox and recipients.', 'Attachments are the right files.'],
    result: 'The email is sent and kept in the conversation; "Archive (mark done)" moves it out of the inbox.',
    warnings: ['"Send reply" sends the email straight away.'],
    undo: 'A sent email cannot be recalled; send a correction.',
    commonMistakes: [{ mistake: 'Replying from a personal mailbox for a company matter.', fix: 'Pick the shared mailbox as the sender.' }],
    workedExample: "A guest asks for parking: Mail center > the email > Reply > 'Parking is at level P3, bay 12.' > Send reply > Archive (mark done).",
    related: ['hand-in-claim'],
    contact: 'Your supervisor, or IT Support for mailbox access.',
  },

  // ───────────────────────────────────────────────────────────────────────────
  {
    id: 'hand-in-claim',
    title: 'Hand in a receipt to claim money back, or ask finance to pay a supplier',
    keywords: ['claim', 'my claims', 'expense claim', 'reimbursement', 'hand in receipt', 'petty cash', 'direct pay', 'pay supplier request', '报销', '报账', '收据报销', '零用钱', 'tuntutan', 'resit tuntutan'],
    module: 'My claims',
    companies: ['conts', 'dream_crafter'],
    purpose: 'Get money back for something you paid for the company (a claim), or ask finance to pay a supplier directly (request payment).',
    prerequisites: ['The receipt, invoice or quotation (photos or a PDF).'],
    who: 'Every staff member.',
    // functions/api/claims/[[path]].ts proxies to the engine as the signed-in person (claimsAssertion); no permission area
    permission: ['POST /api/claims/receipts'],
    page: '/my-claims',
    sidebar: 'HOME > My claims',
    steps: [
      { do: 'Open HOME > My claims and the "Hand in" tab.', highlight: 'Hand in' },
      {
        do: 'Under "Hand in as" choose "Claim to me" (you paid) or "Request payment" (finance pays a supplier).',
        fields: [{ label: 'Hand in as', required: true, value: '"Claim to me" or "Request payment".', example: "'Claim to me'" }],
      },
      {
        do: 'Claim to me: if you paid a supplier, or for a PO, pick them under "Supplier and PO" (optional); add the receipt, then check the date, amount and shop it read. For several production orders, tick them on the Production orders list and press "Claim to me" there: one claim for all of them.',
        fields: [
          { label: 'Paid back by', required: false, value: '"Petty cash" or "Finance, by transfer" (only when your department keeps petty cash). A claim for a PO starts on "Finance, by transfer".', example: "'Finance, by transfer'" },
          { label: 'Whose account', required: false, value: 'For "Finance, by transfer": "Mine", or "Someone else\'s" when another person paid and you hand it in for them.', example: "'Someone else's'" },
          { label: 'Who paid', required: false, value: 'For "Someone else\'s": the person, when their account is saved. Otherwise "Not on the list" and fill in their bank, account number and the name on the account.', example: "'William'" },
          { label: 'Purchase order (optional)', required: false, value: "The PO you paid for; its supplier is the shop and its total the amount, when those are empty.", example: "'TC-PO-2612-006'" },
          { label: 'Date on the receipt', required: true, value: 'Not in the future.', example: "'2026-11-26'" },
          { label: 'Amount', required: true, value: 'The receipt total in RM.', example: "'86.40'" },
          { label: 'Shop (optional)', required: false, value: 'Where you bought it.', example: "'Mr DIY Mid Valley'" },
        ],
      },
      {
        do: 'Request payment: pick the supplier (and its PO if any), add the invoice or quotation and check the total.',
        fields: [
          { label: 'Purchase order (optional)', required: false, value: "The supplier's PO; picking it fills the bill total.", example: "'PO-2611-014'" },
          { label: 'Bill or quotation total', required: true, value: 'The full amount.', example: "'2,450.00'" },
          { label: 'Deposit % (optional)', required: false, value: 'To pay a deposit only.', example: "'50'" },
          { label: 'Pay by (optional)', required: false, value: 'When the supplier must be paid; today or later.', example: "'2026-12-05'" },
        ],
      },
      {
        do: 'Under "What it was for" fill the line(s), add "Anything finance should know (optional)", then click "Hand in" (or "Send to finance" for a request payment).',
        check: 'When there are several lines they must add up to the amount.',
        then: 'It appears under "Mine" with its number; finance checks and pays it.',
      },
    ],
    checkBefore: ['The amount read from the receipt is right.', 'The bank account under "Paid back to" is right for a transfer: one claim is paid to one account.'],
    result: 'A claim or payment request waiting for finance under "Mine"; you see when it is paid.',
    warnings: ['Renovation lines may first go to a reviewer before finance.'],
    undo: 'Under "Mine" use "Withdraw" while finance has not acted; a rejected or withdrawn one can be changed with "Edit and resubmit".',
    commonMistakes: [{ mistake: 'Handing in the same receipt twice.', fix: 'Check "Mine" first; withdraw the duplicate.' }],
    workedExample: "You paid RM 86.40 at Mr DIY for unit supplies: My claims > Hand in > Claim to me > add the receipt photo > Date 2026-11-26 > Amount 86.40 > Shop 'Mr DIY Mid Valley' > line > Hand in.",
    related: ['reply-mail-center'],
    contact: 'Finance.',
  },

  // ─────────────────────────────────────────────────────────────────
  {
    id: 'staff-leaves',
    title: 'Someone resigned: close their account',
    keywords: [
      'resigned', 'resign', 'staff left', 'staff leaving', 'last day', 'close account', 'switch off account', 'disable account', 'deactivate user', 'remove access', 'ex staff',
      '离职', '辞职', '辞工', '停用账号', '关闭账号', '关掉账号', '关账号', '停掉账号', '取消权限',
      'berhenti kerja', 'letak jawatan', 'tutup akaun', 'staf berhenti',
    ],
    module: 'System',
    companies: ['conts', 'dream_crafter'],
    purpose: 'Stop a person who left from signing in, without losing their records.',
    prerequisites: ['Their last working day.', 'Who takes over their open jobs, reservations and approvals.'],
    who: 'Management, for office accounts. HR and operations, for cleaners and technicians.',
    // functions/api/users/[id].ts PATCH {isActive}; the AI Connector never changes accounts (mcpCatalog)
    permission: ['PATCH /api/users/x', 'area:users:full'],
    page: '/system/users',
    sidebar: 'SYSTEM > Users and roles',
    steps: [
      { do: 'Office staff: open SYSTEM > Users and roles and find the person.', check: 'The name and the email: two people can have the same name.' },
      { do: 'Open their row menu, click "Switch off account" and confirm with "Switch off".', highlight: 'Switch off account', then: 'They are signed out at once on every device and cannot sign in. Nothing is deleted.' },
      {
        do: 'Cleaner, technician or anyone on the employee list: open HR > Employees, the "Employee Master" tab, click "Edit" on their row and set the status to "Resigned".',
        page: '/hr/employees',
        fields: [{ label: 'Last working day', required: true, value: 'The last day they work; payroll goes by it.', example: "'2026-12-31'" }],
        check: 'This keeps the record but does not stop their sign-in.',
      },
      { do: 'On the same row click "Switch off".', page: '/hr/employees', then: 'Their app sign-in stops and no new jobs can go to them. Jobs already assigned stay with them: give those to someone else.' },
    ],
    checkBefore: ['It is the right person.', 'Their open work has a new person.'],
    result: 'The person shows as switched off and cannot sign in. Their history and records stay.',
    warnings: [
      'This closes The Conts ERP only. They may still have an account in other company systems (Houzs ERP, HRIS, company email, WhatsApp): ask IT Support to close each one.',
      'The AI cannot open or close an account. A person does it on these screens.',
    ],
    undo: 'Users and roles: "Switch account back on". Employees: "Switch on". Their old password still works.',
    commonMistakes: [
      { mistake: 'Setting the status to "Resigned" and stopping there.', fix: 'The sign-in still works until you also click "Switch off".' },
      { mistake: 'Resetting the password instead.', fix: 'Switch the account off: that also signs them out everywhere.' },
    ],
    workedExample: "Office staff member 'Lina' leaves on 31 December: that evening, Users and roles > Lina > Switch off account > Switch off. Then ask IT Support to close Lina's other accounts.",
    related: ['hand-in-claim'],
    contact: 'Management, or IT Support for the other systems.',
  },
];
