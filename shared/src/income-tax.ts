// Nepal personal income tax for resident natural persons — FY 2083/84
// (Finance Act 2083; IRD notice "आ.व. २०८३/०८४ लागि करको दर प्राकृतिक व्यक्तिको लागि",
// 22 Shrawan 2083). From 2083/84 there is ONE table for everyone: the separate
// married/couple table was removed, so marital status no longer changes tax.
//
// When a new Finance Act changes the bands, change INCOME_TAX_BANDS and
// INCOME_TAX_FY together (and the worked examples in the tests).
export const INCOME_TAX_FY = '2083/84';

// `upTo` is the top of each band in NPR of taxable income per year.
export const INCOME_TAX_BANDS: ReadonlyArray<{ upTo: number; rate: number }> = [
  { upTo: 1_000_000, rate: 0.01 }, // Social Security Tax (SST)
  { upTo: 1_500_000, rate: 0.10 },
  { upTo: 2_500_000, rate: 0.20 },
  { upTo: 4_000_000, rate: 0.27 },
  { upTo: Infinity, rate: 0.29 },
];

// Women whose income is salary: 10% of the tax payable.
export const FEMALE_TAX_REBATE = 0.10;

// Contributions to SSF / approved retirement funds are deductible up to the
// lowest of: the actual contribution, one third of income, Rs 5,00,000 a year.
export const RETIREMENT_DEDUCTION_CAP = 500_000;
export const RETIREMENT_DEDUCTION_SHARE = 1 / 3;

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

// Tax for a year on `taxableIncome` (after deductions).
// sstWaived: SSF / contribution-based pension fund contributors pay no 1% SST.
// female: 10% rebate on the tax.
export function annualIncomeTax(taxableIncome: number, opts: { sstWaived?: boolean; female?: boolean } = {}): number {
  const income = Number.isFinite(taxableIncome) && taxableIncome > 0 ? taxableIncome : 0;
  let tax = 0;
  let floor = 0;
  for (const [i, band] of INCOME_TAX_BANDS.entries()) {
    if (income <= floor) break;
    const inBand = Math.min(income, band.upTo) - floor;
    if (!(i === 0 && opts.sstWaived)) tax += inBand * band.rate;
    floor = band.upTo;
  }
  if (opts.female) tax *= 1 - FEMALE_TAX_REBATE;
  return round2(tax);
}

// Income tax to withhold from one month's salary: the year is projected as
// 12 × this month. Retirement contributions (SSF etc.): the employer's share
// is part of the employee's income, and both shares are deductible (capped).
export function monthlySalaryTax(input: {
  monthlyGross: number;
  employeeRetirement?: number;
  employerRetirement?: number;
  ssfContributor?: boolean;
  female?: boolean;
}): number {
  const gross = Math.max(0, Number(input.monthlyGross) || 0);
  const employee = Math.max(0, Number(input.employeeRetirement) || 0);
  const employer = Math.max(0, Number(input.employerRetirement) || 0);
  const annualIncome = (gross + employer) * 12;
  const deduction = Math.min((employee + employer) * 12, annualIncome * RETIREMENT_DEDUCTION_SHARE, RETIREMENT_DEDUCTION_CAP);
  const tax = annualIncomeTax(annualIncome - deduction, { sstWaived: !!input.ssfContributor, female: !!input.female });
  return round2(tax / 12);
}

// Extra tax for one-off pay in a month (Dashain bonus, overtime — or less pay
// for absent days, as a negative amount). The regular salary is projected
// over the year as in monthlySalaryTax; the one-off amount is added ONCE to
// that year (not × 12), so it is taxed at the band it really falls in.
// Returns the tax on the extra (negative when the extra is negative).
export function salaryTaxOnExtra(input: {
  monthlyGross: number;
  employeeRetirement?: number;
  employerRetirement?: number;
  ssfContributor?: boolean;
  female?: boolean;
}, extra: number): number {
  const amount = Number(extra) || 0;
  if (!amount) return 0;
  const gross = Math.max(0, Number(input.monthlyGross) || 0);
  const employee = Math.max(0, Number(input.employeeRetirement) || 0);
  const employer = Math.max(0, Number(input.employerRetirement) || 0);
  const opts = { sstWaived: !!input.ssfContributor, female: !!input.female };
  const taxable = (income: number) => {
    const deduction = Math.min((employee + employer) * 12, Math.max(0, income) * RETIREMENT_DEDUCTION_SHARE, RETIREMENT_DEDUCTION_CAP);
    return Math.max(0, income - deduction);
  };
  const annualIncome = (gross + employer) * 12;
  return round2(annualIncomeTax(taxable(annualIncome + amount), opts) - annualIncomeTax(taxable(annualIncome), opts));
}
