// What each plan tier includes. The tier a company is on (Basic / Standard /
// Premium — see subscription.ts) decides its features; GeoInfosys can switch
// on extra modules for one client on top (company.enabledModules). A company
// with no plan yet (set up before plans existed) is unrestricted.
//
// Always included, never gated: sales, purchase, returns, clients, vendors,
// quotations, bank accounts, VAT register, TDS, settings, dashboard — and for
// schools: students, classes, attendance, notices, portal.

const FINANCE_CORE = ['FINANCE_TRANSACTIONS', 'FINANCE_LEDGER', 'INVENTORY', 'INVENTORY_STOCK'];
const STANDARD_ADDS = [
  'FINANCE_ADVANCED', // cash flow, Reports page, fixed assets, year close, bank guarantees
  'HRMS', 'HRMS_EMPLOYEES', 'HRMS_ATTENDANCE', 'HRMS_LEAVE', 'HRMS_PAYROLL',
  'WORKFLOW', // workflow jobs and spaces
  'COMMUNICATION_MEMO',
  'BULK_IMPORT', 'BULK_IMPORT_EMPLOYEES', 'BULK_IMPORT_ITEMS',
];
const PREMIUM_ADDS = ['AI', 'AI_NOTICES', 'AI_INSIGHTS', 'AI_REPORT_CARDS', 'COMMUNICATION'];
const SCHOOL_STANDARD_ADDS = [
  'SCHOOL_ACADEMICS', 'SCHOOL_ACADEMICS_ROUTINE', 'SCHOOL_ACADEMICS_EXAMS', 'SCHOOL_ACADEMICS_STUDY_MATERIALS', 'SCHOOL_ACADEMICS_HOMEWORK',
  'BULK_IMPORT_STUDENTS',
];
const SCHOOL_PREMIUM_ADDS = ['FACILITIES', 'FACILITIES_LIBRARY', 'FACILITIES_HOSTEL', 'FACILITIES_TRANSPORT'];

type Tier = 'BASIC' | 'STANDARD' | 'PREMIUM';

const BUSINESS_TIERS: Record<Tier, string[]> = {
  BASIC: ['BASE', ...FINANCE_CORE],
  STANDARD: ['BASE', ...FINANCE_CORE, ...STANDARD_ADDS],
  PREMIUM: ['BASE', ...FINANCE_CORE, ...STANDARD_ADDS, ...PREMIUM_ADDS],
};
const SCHOOL_TIERS: Record<Tier, string[]> = {
  BASIC: ['BASE', 'FINANCE_FEES', ...FINANCE_CORE],
  STANDARD: ['BASE', 'FINANCE_FEES', ...FINANCE_CORE, ...STANDARD_ADDS, ...SCHOOL_STANDARD_ADDS],
  PREMIUM: ['BASE', 'FINANCE_FEES', ...FINANCE_CORE, ...STANDARD_ADDS, ...SCHOOL_STANDARD_ADDS, ...PREMIUM_ADDS, ...SCHOOL_PREMIUM_ADDS],
};

export function tierModules(businessType: string | null | undefined, tier: string | null | undefined): string[] {
  if (tier !== 'BASIC' && tier !== 'STANDARD' && tier !== 'PREMIUM') return [];
  return (String(businessType ?? '').toUpperCase() === 'SCHOOL' ? SCHOOL_TIERS : BUSINESS_TIERS)[tier];
}

// The modules a company can use: its tier's, plus any extras. null = no limit
// (no plan yet, and no modules chosen by hand).
export function effectiveModules(company: { businessType?: string | null; planTier?: string | null; enabledModules?: string[] | null }): string[] | null {
  const extras = company.enabledModules ?? [];
  const fromTier = tierModules(company.businessType, company.planTier);
  if (!fromTier.length && !extras.length) return null;
  if (!fromTier.length) return [...new Set([...extras, ...legacyGrants(extras)])];
  return [...new Set([...fromTier, ...extras])];
}

// A company set up before plans, with modules picked by hand, keeps what
// those modules used to open: Workflow was never gated, year close / fixed
// assets / bank guarantees / cash flow sat under Ledger and Transactions, and
// any bulk-import choice opened the importer.
function legacyGrants(modules: string[]): string[] {
  const out = ['WORKFLOW'];
  if (modules.some((m) => m === 'FINANCE' || m === 'FINANCE_LEDGER' || m === 'FINANCE_TRANSACTIONS')) out.push('FINANCE_ADVANCED');
  if (modules.some((m) => m.startsWith('BULK_IMPORT'))) out.push('BULK_IMPORT');
  return out;
}

// "FINANCE_LEDGER" is also satisfied by the old aggregate "FINANCE" key.
export function hasModule(modules: string[] | null, key: string): boolean {
  if (modules === null) return true;
  if (modules.includes(key)) return true;
  return key.startsWith('FINANCE_') && key !== 'FINANCE_ADVANCED' && modules.includes('FINANCE');
}
