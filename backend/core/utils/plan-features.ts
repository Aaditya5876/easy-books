import { ForbiddenException } from '@nestjs/common';
import { PLAN_FEATURES, effectiveModules, hasModule } from '@easy-books/shared';

type CompanyReader = {
  company: { findUnique(args: { where: { id: string }; select: { enabledModules: true; businessType: true; planTier: true } }): Promise<{ enabledModules: string[]; businessType: string | null; planTier: string | null } | null> };
};

// The plan refusal everyone sees: names the feature, not a code.
export function planRefusal(key: string) {
  const label = PLAN_FEATURES.find((f) => f.key === key)?.label ?? key.replace(/^FEATURE_|_/g, ' ').trim();
  return new ForbiddenException(`${label} is not included in your plan. Upgrade your plan, or ask GeoInfosys to add it.`);
}

// Whether a company's plan (tier + extras) includes a feature. A company with
// no plan and no hand-picked modules is unrestricted.
export async function companyHas(db: CompanyReader, companyId: string, key: string): Promise<boolean> {
  const company = await db.company.findUnique({ where: { id: companyId }, select: { enabledModules: true, businessType: true, planTier: true } });
  if (!company) return false;
  return hasModule(effectiveModules(company), key);
}

export async function assertCompanyHas(db: CompanyReader, companyId: string, key: string): Promise<void> {
  if (!(await companyHas(db, companyId, key))) throw planRefusal(key);
}

// For a create/update body: refuse a gated field only when it is being set to
// something new. Clearing it, or sending back the saved value, is allowed, so
// a company moved to a smaller plan can still edit the rest of the record.
export function settingNewValue(dto: Record<string, unknown>, fields: string[], saved?: Record<string, unknown> | null): boolean {
  const norm = (v: unknown) => (v === undefined || v === null || v === '' ? null : v instanceof Date ? v.toISOString().slice(0, 10) : String(v));
  const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}/.test(v);
  return fields.some((f) => {
    if (!(f in dto)) return false;
    const next = norm(dto[f]);
    if (next === null) return false;
    const before = norm(saved?.[f]);
    if (before === null) return true;
    if (before === next || Number(before) === Number(next) && !Number.isNaN(Number(next))) return false;
    return !(isDate(before) && isDate(next) && before.slice(0, 10) === next.slice(0, 10));
  });
}
