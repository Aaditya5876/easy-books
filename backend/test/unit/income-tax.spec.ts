import { annualIncomeTax, monthlySalaryTax, salaryTaxOnExtra, INCOME_TAX_FY } from '@easy-books/shared';

// Nepal personal income tax, FY 2083/84 (Finance Act 2083): one table for
// everyone (the married/couple table was removed): 1% (Social Security Tax)
// up to 10 lakh, 10% to 15 lakh, 20% to 25 lakh, 27% to 40 lakh, 29% above.
describe('Income tax FY 2083/84', () => {
  it('is the 2083/84 table', () => {
    expect(INCOME_TAX_FY).toBe('2083/84');
  });

  describe('annualIncomeTax — the slab table', () => {
    it.each([
      [0, 0],
      [600_000, 6_000], // all in the 1% band
      [1_000_000, 10_000], // top of the 1% band
      [1_500_000, 60_000], // 10,000 + 50,000
      [1_800_000, 120_000], // 10,000 + 50,000 + 3,00,000 × 20%
      [2_500_000, 260_000], // 10,000 + 50,000 + 2,00,000
      [4_000_000, 665_000], // … + 4,05,000
      [5_000_000, 955_000], // published example: 50 lakh → 9,55,000
      [6_000_000, 1_245_000], // published example (IRD): 60 lakh → 12,45,000
    ])('Rs %d → Rs %d', (income, tax) => {
      expect(annualIncomeTax(income)).toBe(tax);
    });

    it('SSF / pension-fund contributors pay no 1% Social Security Tax', () => {
      expect(annualIncomeTax(600_000, { sstWaived: true })).toBe(0);
      expect(annualIncomeTax(1_800_000, { sstWaived: true })).toBe(110_000);
    });

    it('women with salary income get a 10% rebate on the tax', () => {
      expect(annualIncomeTax(1_800_000, { female: true })).toBe(108_000);
      expect(annualIncomeTax(1_800_000, { female: true, sstWaived: true })).toBe(99_000);
    });

    it('bad or negative income is no tax, never a negative number', () => {
      expect(annualIncomeTax(-5)).toBe(0);
      expect(annualIncomeTax(Number.NaN)).toBe(0);
    });
  });

  describe('monthlySalaryTax — what a payslip withholds', () => {
    it('no SSF: tax on 12 × gross, spread over 12 months', () => {
      expect(monthlySalaryTax({ monthlyGross: 50_000 })).toBe(500); // 6,00,000 → 6,000/yr
      expect(monthlySalaryTax({ monthlyGross: 150_000 })).toBe(10_000); // 18,00,000 → 1,20,000/yr
    });

    it('SSF: employer share counts as income, both shares are deducted (capped), no 1% band', () => {
      // 50,000 basic; SSF 11% (5,500) + 20% (10,000).
      // Income 12 × 60,000 = 7,20,000; deduction min(1,86,000, ⅓ = 2,40,000, 5,00,000) = 1,86,000
      // Taxable 5,34,000 — all in the waived 1% band → 0.
      expect(monthlySalaryTax({ monthlyGross: 50_000, employeeRetirement: 5_500, employerRetirement: 10_000, ssfContributor: true })).toBe(0);
    });

    it('the retirement deduction is capped at Rs 5,00,000 a year', () => {
      // Gross 2,50,000 (basic 2,00,000); SSF 22,000 + 40,000.
      // Income 12 × 2,90,000 = 34,80,000; deduction min(7,44,000, 11,60,000, 5,00,000) = 5,00,000
      // Taxable 29,80,000 → 0 + 50,000 + 2,00,000 + 4,80,000 × 27% (1,29,600) = 3,79,600/yr
      expect(monthlySalaryTax({ monthlyGross: 250_000, employeeRetirement: 22_000, employerRetirement: 40_000, ssfContributor: true })).toBe(31_633.33);
    });

    it('…and at one third of income', () => {
      // Gross 30,000 with an unusually large 15,000 contribution each side.
      // Income 12 × 45,000 = 5,40,000; deduction min(3,60,000, ⅓ = 1,80,000, 5,00,000) = 1,80,000
      // Taxable 3,60,000 × 1% = 3,600/yr → 300/month (not waived: ssfContributor false)
      expect(monthlySalaryTax({ monthlyGross: 30_000, employeeRetirement: 15_000, employerRetirement: 15_000 })).toBe(300);
    });

    it('female rebate on the payslip', () => {
      expect(monthlySalaryTax({ monthlyGross: 150_000, female: true })).toBe(9_000);
    });
  });
});

// One-off pay (Dashain bonus, overtime) is added once to the projected year and
// taxed at the band it falls in — worked by hand from the FY 2083/84 table.
describe('salaryTaxOnExtra — bonus / overtime / absences in one month', () => {
  it('Rs 1,50,000 a month (year 18 lakh, in the 20% band): a 1,50,000 bonus costs 30,000', () => {
    expect(salaryTaxOnExtra({ monthlyGross: 150_000 }, 150_000)).toBe(30_000);
  });
  it('a bonus crossing a band: 80,000 a month + 80,000 bonus → 40,000 at 1% + 40,000 at 10% = 4,400', () => {
    expect(salaryTaxOnExtra({ monthlyGross: 80_000 }, 80_000)).toBe(4_400);
  });
  it('absent days reduce it: −10,000 at 20% = −2,000', () => {
    expect(salaryTaxOnExtra({ monthlyGross: 150_000 }, -10_000)).toBe(-2_000);
  });
  it('women get the 10% rebate on it too', () => {
    expect(salaryTaxOnExtra({ monthlyGross: 150_000, female: true }, 150_000)).toBe(27_000);
  });
  it('SSF contributor: taxable 10.68 lakh → 11.68 lakh, all in the 10% band (1% waived) = 10,000', () => {
    expect(salaryTaxOnExtra({ monthlyGross: 100_000, employeeRetirement: 11_000, employerRetirement: 20_000, ssfContributor: true }, 100_000)).toBe(10_000);
  });
  it('nothing extra, nothing to add', () => {
    expect(salaryTaxOnExtra({ monthlyGross: 150_000 }, 0)).toBe(0);
  });
});
