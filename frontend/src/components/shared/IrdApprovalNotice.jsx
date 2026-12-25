import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle } from 'lucide-react';
import { companyApi } from '@/api';
import { getActiveCompanyId } from '@/lib/companyContext';

// Finance Ordinance 2083: a business needs IRD approval before its first
// electronic bill. Until its approval number is in Settings, a VAT bill shows
// this reminder. It never stops billing.
export default function IrdApprovalNotice({ show }) {
  const { t } = useTranslation();
  const companyId = getActiveCompanyId();
  const { data: company } = useQuery({
    queryKey: ['company', companyId],
    queryFn: () => companyApi.get(companyId).then((r) => r.data),
    enabled: !!companyId && !!show,
    staleTime: 5 * 60 * 1000,
  });
  if (!show || !company || company.businessType === 'SCHOOL' || company.irdBillingApprovalNumber) return null;
  return (
    <div role="note" className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-200">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
      <span>
        {t('sales.irdApprovalMissing', { defaultValue: 'IRD approval for e-billing is not recorded. Get it from IRD before issuing electronic VAT bills, then add the number in' })}{' '}
        <a href="/settings" className="font-medium underline">{t('sales.irdApprovalSettings', { defaultValue: 'Settings → Company' })}</a>.
      </span>
    </div>
  );
}
