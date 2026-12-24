export const SO_TERMINAL_STATES = [
  'CANCELLED', 'CLOSED', 'SHIPPED', 'DELIVERED', 'INVOICED', 'DRAFT',
  'RENO_CONFIRMED', 'RENO_IN_PROGRESS', 'RENO_COMPLETED',
] as const;

export const SO_TERMINAL_STATES_PGREST = `(${SO_TERMINAL_STATES.join(',')})`;

export type SoTerminalState = (typeof SO_TERMINAL_STATES)[number];
