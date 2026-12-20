import { Lock } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { useAuth } from '@/lib/AuthContext';
import { useModules } from '@/lib/useModules';
import { lockedMessage } from '@/lib/planFeatures';

// For features inside pages that belong to a plan. `has(key)` says whether
// the company's plan (or a paid extra) includes it; `guard(key, fn)` runs fn,
// or explains that the feature is in a higher plan.
export function usePlanFeature() {
  const { t } = useTranslation();
  const { user } = useAuth();
  const { has } = useModules();
  const explain = (key) => toast.info(lockedMessage(t, key, user?.defaultCompany?.businessType));
  const guard = (key, fn) => (...args) => {
    if (!has(key)) { args[0]?.stopPropagation?.(); explain(key); return undefined; }
    return fn(...args);
  };
  return { has, guard, explain };
}

// A small lock shown next to a button's label when its feature isn't in the plan.
export function LockMark({ feature }) {
  const { has } = useModules();
  if (has(feature)) return null;
  return <Lock className="ml-1 inline h-3 w-3 text-muted-foreground" aria-label="Not in your plan" />;
}
