import { describe, expect, it } from 'vitest';
import { EMPTY_TRADE, chargesTotal, nprLineTotals, tradeError, tradePayload, tradeRate } from './trade';

const trade = (patch = {}) => ({ ...EMPTY_TRADE, enabled: true, rate: '133.5', ...patch });

describe('import / export form helpers', () => {
  it('needs a currency, a rate for a foreign one, and an amount on each cost', () => {
    expect(tradeError({ ...EMPTY_TRADE })).toBeNull();
    expect(tradeError(trade({ currency: 'US' }))).toBe('tradeCurrency');
    expect(tradeError(trade({ rate: '' }))).toBe('tradeRate');
    expect(tradeError(trade({ currency: 'NPR', rate: '' }))).toBeNull();
    expect(tradeError(trade({ charges: [{ kind: 'FREIGHT', amount: '', method: 'CASH' }] }))).toBe('tradeCharge');
  });

  it('converts lines to NPR at the rate (1 for rupees, 0 until typed)', () => {
    expect(nprLineTotals([{ total: 2000 }, { total: 200 }], trade())).toEqual([267000, 26700]);
    expect(tradeRate(trade({ currency: 'NPR' }))).toBe(1);
    expect(tradeRate(trade({ rate: '' }))).toBe(0);
    expect(tradeRate({ ...EMPTY_TRADE })).toBe(1);
  });

  it('builds the payload: rate only for a foreign currency, export details only on a sale', () => {
    const v = trade({
      rate_type: 'FLOATING', terms: 'FOB', country: 'USA', declaration_number: 'EX-1',
      charges: [{ kind: 'FREIGHT', label: ' DHL ', amount: '15000', method: 'BANK_TRANSFER', bank_account_id: 'b1' }, { kind: 'INSURANCE', label: '', amount: '2500', method: 'CASH', bank_account_id: 'b1' }],
    });
    expect(chargesTotal(v)).toBe(17500);
    expect(tradePayload(v, 'purchase')).toEqual({
      currency: 'USD', exchangeRate: 133.5, rateType: 'FLOATING', priceTerms: 'FOB',
      charges: [
        { kind: 'FREIGHT', label: 'DHL', amount: 15000, paymentMethod: 'BANK_TRANSFER', bankAccountId: 'b1' },
        { kind: 'INSURANCE', amount: 2500, paymentMethod: 'CASH' },
      ],
    });
    expect(tradePayload(v, 'sales')).toMatchObject({ country: 'USA', declarationNumber: 'EX-1' });
    expect(tradePayload(trade({ currency: 'NPR' }), 'purchase')).toEqual({ currency: 'NPR', priceTerms: 'CIF', charges: [] });
    expect(tradePayload({ ...EMPTY_TRADE }, 'purchase')).toBeUndefined();
  });
});
