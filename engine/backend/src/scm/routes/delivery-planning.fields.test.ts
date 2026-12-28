import { describe, expect, it } from 'vitest';

import { HC_MESSAGE_STATUS_VALUES } from './delivery-planning-fields';

describe('delivery_message_status whitelist', () => {
  it('is the 23-value workflow set, with no duplicates', () => {
    expect(HC_MESSAGE_STATUS_VALUES).toHaveLength(23);
    expect(new Set(HC_MESSAGE_STATUS_VALUES).size).toBe(23);
  });

  it('carries the workflow endpoints the board offers', () => {
    expect(HC_MESSAGE_STATUS_VALUES).toContain('To Send Delivery Date');
    expect(HC_MESSAGE_STATUS_VALUES).toContain('Pending Customer Reply (D)');
    expect(HC_MESSAGE_STATUS_VALUES).toContain('Done Remind');
  });

  it('excludes "Done All" — that is the SEND status, not a message status', () => {
    expect(HC_MESSAGE_STATUS_VALUES).not.toContain('Done All');
  });
});
