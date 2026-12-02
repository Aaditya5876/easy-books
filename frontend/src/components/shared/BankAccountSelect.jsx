import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { bankAccountApi } from '@/api';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

// The company's saved bank / wallet accounts (Settings → Bank accounts).
export function useBankAccounts() {
  const [banks, setBanks] = useState(null);
  useEffect(() => {
    let alive = true;
    bankAccountApi.list()
      .then((res) => { if (alive) setBanks(Array.isArray(res.data) ? res.data : []); })
      .catch(() => { if (alive) setBanks([]); });
    return () => { alive = false; };
  }, []);
  return banks;
}

const LATER = '__later__';

// Which bank the money goes through. With one saved bank it is picked for you;
// with none the field is not shown (the books use a shared "Bank Account").
// `allowLater`: a customer's cheque can be deposited later (Cheques page).
export function BankAccountSelect({ banks, value, onChange, label, allowLater = false, laterLabel, className }) {
  const { t } = useTranslation();
  const list = banks || [];
  useEffect(() => {
    if (!value && !allowLater && list.length === 1) onChange(list[0].id);
  }, [list.length, value, allowLater]);
  if (!list.length) {
    return banks ? (
      <p className={`text-[11px] text-muted-foreground ${className || ''}`}>
        {t('banks.noneSaved', { defaultValue: 'No bank account saved.' })}{' '}
        <Link to="/settings" className="underline">{t('banks.addInSettings', { defaultValue: 'Add one in Settings' })}</Link>
      </p>
    ) : null;
  }
  return (
    <div className={className}>
      <Label className="text-xs">{label || t('banks.bank', { defaultValue: 'Bank' })}</Label>
      <Select value={value || (allowLater ? LATER : '')} onValueChange={(v) => onChange(v === LATER ? '' : v)}>
        <SelectTrigger className={`h-8 text-sm ${!value && !allowLater && list.length > 1 ? 'border-amber-400' : ''}`}>
          <SelectValue placeholder={t('banks.choose', { defaultValue: 'Choose bank' })} />
        </SelectTrigger>
        <SelectContent>
          {allowLater && <SelectItem value={LATER}>{laterLabel || t('banks.depositLater', { defaultValue: 'Choose when depositing' })}</SelectItem>}
          {list.map((b) => <SelectItem key={b.id} value={b.id}>{b.bankName} · {b.accountNumber}</SelectItem>)}
        </SelectContent>
      </Select>
    </div>
  );
}

// Bank + cheque fields under "Paid by" / "Received by": a bank for anything
// but cash; for a cheque also its number and the date written on it.
// value: { method, bank_account_id, reference, cheque_date }
export function MoneyDetails({ kind, value, onChange, banks }) {
  const { t } = useTranslation();
  const isSale = kind === 'sales';
  if (!value.method || value.method === 'CASH') return null;
  const cheque = value.method === 'CHEQUE';
  return (
    <div className="col-span-2 grid grid-cols-2 gap-2">
      <BankAccountSelect
        className={cheque ? '' : 'col-span-2'}
        banks={banks}
        value={value.bank_account_id}
        onChange={(id) => onChange({ bank_account_id: id })}
        allowLater={isSale && cheque}
        label={isSale
          ? (cheque ? t('banks.depositInto', { defaultValue: 'Deposit into' }) : t('banks.receivedInto', { defaultValue: 'Received into' }))
          : (cheque ? t('banks.chequeFrom', { defaultValue: 'Cheque from (our bank)' }) : t('banks.paidFrom', { defaultValue: 'Paid from' }))}
      />
      {cheque && (
        <div>
          <Label className="text-xs">{t('banks.chequeDate', { defaultValue: 'Date on cheque' })}</Label>
          <Input type="date" className="h-8 text-sm" value={value.cheque_date || ''} onChange={(e) => onChange({ cheque_date: e.target.value })} />
        </div>
      )}
    </div>
  );
}
