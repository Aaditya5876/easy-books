import { describe, it, expect } from 'vitest';
import { PARTY_METHOD, FROM_PARTY_METHOD } from './partyPayment';

describe('party payment methods', () => {
  it('map both ways', () => {
    for (const [ui, apiValue] of Object.entries(PARTY_METHOD)) expect(FROM_PARTY_METHOD[apiValue]).toBe(ui);
  });
});
