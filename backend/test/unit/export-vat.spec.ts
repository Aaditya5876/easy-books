import { exportLineVat, EXPORT_SERVICE_RULE_START } from '@easy-books/shared';

// VAT Act Schedule 2 as amended by Finance Ordinance No. 21 of 2083 (in force
// 9 Dec 2026): a service exported is zero-rated only when billed in foreign
// currency. Billed in NPR, it is taxed at 13%. Goods exported stay zero-rated.
describe('exportLineVat (export services zero-rated only in foreign currency)', () => {
  const after = '2026-12-20';
  const before = '2026-12-01';
  const goods = { service: false, vatExempt: false };
  const service = { service: true, vatExempt: false };

  it('the rule starts on 9 Dec 2026 (23 Mangsir 2083)', () => {
    expect(EXPORT_SERVICE_RULE_START).toBe('2026-12-09');
  });

  it('foreign currency: everything zero-rated, no VAT bill', () => {
    expect(exportLineVat({ foreign: true, billDate: after, lines: [goods, service], labour: 0 })).toEqual({ isVat: false, noVat: [true, true] });
  });

  it('NPR goods only: zero-rated, no VAT bill', () => {
    expect(exportLineVat({ foreign: false, billDate: after, lines: [goods], labour: 0 })).toEqual({ isVat: false, noVat: [true] });
  });

  it('NPR service: taxed at 13%; goods on the same bill stay zero-rated', () => {
    expect(exportLineVat({ foreign: false, billDate: after, lines: [goods, service], labour: 0 })).toEqual({ isVat: true, noVat: [true, false] });
  });

  it('NPR labour is a service too', () => {
    expect(exportLineVat({ foreign: false, billDate: after, lines: [goods], labour: 500 })).toEqual({ isVat: true, noVat: [true] });
  });

  it('an exempt service stays exempt (no VAT), and alone makes no VAT bill', () => {
    expect(exportLineVat({ foreign: false, billDate: after, lines: [{ service: true, vatExempt: true }], labour: 0 })).toEqual({ isVat: false, noVat: [true] });
  });

  it('a bill dated before the rule keeps the old treatment (all zero-rated)', () => {
    expect(exportLineVat({ foreign: false, billDate: before, lines: [service], labour: 500 })).toEqual({ isVat: false, noVat: [true] });
    expect(exportLineVat({ foreign: false, billDate: new Date('2026-12-09T00:00:00Z'), lines: [service], labour: 0 }).isVat).toBe(true);
  });
});
