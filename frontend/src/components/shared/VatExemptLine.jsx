import { useTranslation } from 'react-i18next';
import InfoTip from '@/components/shared/InfoTip';

// A bill line's "VAT-free" tick (VAT Act Schedule 1 goods / services): starts
// from the stock item's setting and can be changed for this line.
export default function VatExemptLine({ checked, onChange }) {
  const { t } = useTranslation();
  return (
    <span className="mt-1 flex items-center gap-1 text-[11px] text-muted-foreground">
      <label className="flex items-center gap-1" title={t('bills.vatExemptLineTip', { defaultValue: 'No VAT on this line (VAT-exempt goods or services)' })}>
        <input type="checkbox" checked={!!checked} onChange={(e) => onChange(e.target.checked)} />
        {t('bills.vatExemptLine', { defaultValue: 'VAT-free' })}
      </label>
      <InfoTip tip="vatExemptLine" />
    </span>
  );
}

// Under the VAT total: how much of the bill is VAT-exempt (only when some is).
export function VatExemptSummary({ exempt, className = 'flex justify-between text-sm' }) {
  const { t } = useTranslation();
  if (!(exempt > 0)) return null;
  return (
    <div className={className}>
      <span className="text-muted-foreground">{t('bills.vatExemptTotal', { defaultValue: 'VAT-free items (no VAT)' })}</span>
      <span className="font-mono">NPR {exempt.toLocaleString()}</span>
    </div>
  );
}
