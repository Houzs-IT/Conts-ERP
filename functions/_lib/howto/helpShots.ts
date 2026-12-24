export type HelpShot = { file: string; w: number; h: number; boxes: Record<string, [number, number, number, number]> };
export const HELP_SHOTS_CAPTURED_AT = '2026-11-27';
export const HELP_SHOTS: Record<string, HelpShot> = {
 "/reservations/bookings": {
  "file": "reservations-bookings.webp",
  "w": 1280,
  "h": 800,
  "boxes": {
   "Create reservation": [
    1084,
    147,
    160,
    36
   ],
   "Import": [
    856,
    147,
    92,
    36
   ],
   "Reservations": [
    284,
    128,
    151,
    32
   ],
   "Guest total": [
    984,
    554,
    80,
    27
   ],
   "Service fee": [
    1080,
    560,
    94,
    16
   ],
   "Host payout": [
    1181,
    546,
    99,
    43
   ]
  }
 },
 "/operations/today": {
  "file": "operations-today.webp",
  "w": 1280,
  "h": 800,
  "boxes": {
   "Open Cleaning": [
    1105,
    168,
    139,
    36
   ],
   "Cleaning jobs done": [
    673,
    296,
    182,
    69
   ],
   "Maintenance": [
    867,
    296,
    183,
    69
   ]
  }
 },
 "/operations/cleaning": {
  "file": "operations-cleaning.webp",
  "w": 1280,
  "h": 800,
  "boxes": {
   "Add cleaning job": [
    1092,
    169,
    152,
    36
   ],
   "Board": [
    574,
    171,
    58,
    32
   ],
   "History": [
    634,
    171,
    65,
    32
   ],
   "Pay": [
    760,
    171,
    44,
    32
   ],
   "Prices": [
    701,
    171,
    57,
    32
   ],
   "Outside billing": [
    806,
    171,
    108,
    32
   ]
  }
 },
 "/operations/maintenance": {
  "file": "operations-maintenance.webp",
  "w": 1280,
  "h": 800,
  "boxes": {
   "Add maintenance job": [
    838,
    222,
    178,
    36
   ],
   "Add pass key job": [
    678,
    222,
    152,
    36
   ],
   "Profit by job": [
    411,
    222,
    125,
    36
   ],
   "Technicians": [
    284,
    222,
    119,
    36
   ],
   "Owner approval": [
    451,
    279,
    159,
    30
   ]
  }
 },
 "/reservations/calendar": {
  "file": "reservations-calendar.webp",
  "w": 1280,
  "h": 800,
  "boxes": {
   "Block nights": [
    1016,
    170,
    124,
    36
   ],
   "Update prices": [
    875,
    170,
    133,
    36
   ]
  }
 },
 "/owners": {
  "file": "owners.webp",
  "w": 1280,
  "h": 800,
  "boxes": {
   "Add owner": [
    1127,
    218,
    117,
    36
   ],
   "Unit statements (.zip)": [
    1044,
    275,
    200,
    36
   ],
   "Owners": [
    286,
    129,
    69,
    35
   ],
   "Gross income": [
    982,
    689,
    136,
    27
   ]
  }
 },
 "/properties/units": {
  "file": "properties-units.webp",
  "w": 1280,
  "h": 800,
  "boxes": {
   "Add unit": [
    1141,
    196,
    103,
    36
   ],
   "All units": [
    286,
    129,
    72,
    35
   ],
   "Pass key": [
    360,
    129,
    73,
    35
   ],
   "Scheduled changes": [
    435,
    129,
    137,
    35
   ],
   "Agent to let": [
    574,
    129,
    94,
    35
   ],
   "Unit settings": [
    670,
    129,
    99,
    35
   ]
  }
 },
 "/properties/units/new": {
  "file": "properties-units-new.webp",
  "w": 1280,
  "h": 800,
  "boxes": {
   "Add unit": [
    284,
    224,
    104,
    32
   ]
  }
 },
 "/properties/agent-to-let": {
  "file": "properties-agent-to-let.webp",
  "w": 1280,
  "h": 800,
  "boxes": {
   "Record a unit to let": [
    1079,
    218,
    165,
    36
   ],
   "Looking for a tenant": [
    284,
    274,
    312,
    98
   ],
   "Rented": [
    435,
    410,
    73,
    30
   ]
  }
 },
 "/finance/payables": {
  "file": "finance-payables.webp",
  "w": 1280,
  "h": 800,
  "boxes": {
   "Add utility bill": [
    1020,
    170,
    112,
    36
   ],
   "Add expense": [
    1140,
    170,
    104,
    36
   ],
   "Utility bills": [
    898,
    170,
    114,
    36
   ],
   "Generate report": [
    768,
    170,
    122,
    36
   ],
   "Accounts payable": [
    284,
    151,
    209,
    32
   ]
  }
 },
 "/owners/statements": {
  "file": "owners-statements.webp",
  "w": 1280,
  "h": 800,
  "boxes": {
   "Generate statements": [
    1070,
    217,
    174,
    36
   ],
   "Previous period": [
    931,
    217,
    32,
    36
   ],
   "Next period": [
    1028,
    217,
    32,
    36
   ],
   "Deductions": [
    687,
    129,
    91,
    35
   ]
  }
 },
 "/owners/payouts": {
  "file": "owners-payouts.webp",
  "w": 1280,
  "h": 800,
  "boxes": {
   "Start payout run": [
    1096,
    218,
    148,
    36
   ],
   "Mark paid": [
    1149,
    779,
    88,
    21
   ],
   "Try again": [
    1141,
    409,
    82,
    36
   ],
   "Owner payouts": [
    490,
    129,
    113,
    35
   ]
  }
 },
 "/performance/pricing": {
  "file": "performance-pricing.webp",
  "w": 1280,
  "h": 800,
  "boxes": {
   "Unit prices": [
    289,
    346,
    80,
    30
   ],
   "Batch edit": [
    373,
    346,
    77,
    30
   ],
   "Public holidays": [
    454,
    346,
    104,
    30
   ]
  }
 },
 "/performance/reviews": {
  "file": "performance-reviews.webp",
  "w": 1280,
  "h": 800,
  "boxes": {
   "Review guests": [
    508,
    226,
    93,
    44
   ],
   "Overview": [
    284,
    226,
    69,
    44
   ],
   "All reviews": [
    353,
    226,
    74,
    44
   ],
   "Bad reviews": [
    427,
    226,
    81,
    44
   ],
   "Unit health": [
    601,
    226,
    76,
    44
   ],
   "Cleaners": [
    677,
    226,
    62,
    44
   ]
  }
 },
 "/my-claims": {
  "file": "my-claims.webp",
  "w": 1280,
  "h": 800,
  "boxes": {
   "Hand in": [
    289,
    301,
    65,
    30
   ],
   "Mine": [
    358,
    301,
    49,
    30
   ],
   "To review": [
    411,
    301,
    74,
    30
   ]
  }
 }
};
