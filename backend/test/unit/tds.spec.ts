import { billTds, tdsForPayment, TDS_RATE_PRESETS, tdsDepositDueBs } from '@easy-books/shared';

// TDS (tax deducted at source): a % of the bill's amount BEFORE VAT, kept back
// when the bill is paid. Rs 10,000 + 13% VAT = 11,300; TDS 1.5% = 150;
// the vendor is paid 11,150 and the 150 is owed to IRD.
describe('TDS', () => {
  const bill = { totalAmount: 11_300, vatAmount: 1_300, tdsRate: 1.5 };

  it('the presets are the common Nepal rates', () => {
    expect(TDS_RATE_PRESETS.map((p) => p.rate)).toEqual([1.5, 10, 15]);
  });

  describe('billTds — on the amount before VAT, never on the VAT', () => {
    it('10,000 + VAT → 150', () => expect(billTds(bill)).toBe(150));
    it('no VAT bill: on the whole amount', () => expect(billTds({ totalAmount: 10_000, vatAmount: 0, tdsRate: 1.5 })).toBe(150));
    it('15% on a PAN-only service of 20,000 → 3,000', () => expect(billTds({ totalAmount: 20_000, vatAmount: 0, tdsRate: 15 })).toBe(3_000));
    it('rounds to paisa', () => expect(billTds({ totalAmount: 1_130.57, vatAmount: 130.07, tdsRate: 1.5 })).toBe(15.01)); // 1,000.50 × 1.5%
    it('no rate → 0', () => {
      expect(billTds({ totalAmount: 11_300, vatAmount: 1_300, tdsRate: 0 })).toBe(0);
      expect(billTds({ totalAmount: 11_300, vatAmount: 1_300, tdsRate: null })).toBe(0);
    });
  });

  describe('tdsForPayment — what one payment withholds', () => {
    it('paying the whole net amount: the full TDS, and the bill is settled', () => {
      expect(tdsForPayment({ ...bill, settled: 0, tdsWithheld: 0 }, 11_150)).toEqual({ tds: 150, settles: 11_300, netDue: 11_150 });
    });

    it('part payments withhold in proportion; the last one takes exactly what is left', () => {
      const first = tdsForPayment({ ...bill, settled: 0, tdsWithheld: 0 }, 5_000);
      expect(first).toEqual({ tds: 67.26, settles: 5_067.26, netDue: 11_150 }); // 5,000 × 150 / 11,150
      const second = tdsForPayment({ ...bill, settled: 5_067.26, tdsWithheld: 67.26 }, 6_150);
      expect(second).toEqual({ tds: 82.74, settles: 6_232.74, netDue: 6_150 });
      expect(first.tds + second.tds).toBeCloseTo(150, 2);
      expect(first.settles + second.settles).toBeCloseTo(11_300, 2);
    });

    it('paying more than the net amount due is refused', () => {
      expect(() => tdsForPayment({ ...bill, settled: 0, tdsWithheld: 0 }, 11_300)).toThrow(/more than the amount due \(11150\)/);
    });

    it('a bill without TDS: the payment is the settlement', () => {
      expect(tdsForPayment({ totalAmount: 5_000, vatAmount: 0, tdsRate: 0, settled: 1_000, tdsWithheld: 0 }, 4_000)).toEqual({ tds: 0, settles: 4_000, netDue: 4_000 });
    });
  });

  describe('tdsDepositDueBs — deposit and e-TDS by the 25th of the next Nepali month', () => {
    it.each([
      ['2083-08', '2083-09-25'],
      ['2083-12', '2084-01-25'],
    ])('TDS withheld in %s is due %s', (month, due) => {
      expect(tdsDepositDueBs(month)).toBe(due);
    });
  });
});
