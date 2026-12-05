import { hasModule } from '@easy-books/shared';
import { useAuth } from './AuthContext';

// What the company's plan includes: its tier's features plus any extras
// GeoInfosys switched on (shared/plan-modules.ts). null = no limit.
export function useModules() {
  const { user } = useAuth();
  const company = user?.defaultCompany;
  const modules = company?.effectiveModules !== undefined
    ? company.effectiveModules
    : (company?.enabledModules?.length ? company.enabledModules : null);
  return { modules, has: (key) => !key || hasModule(modules, key) };
}
