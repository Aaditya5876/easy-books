import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Search, X, FileText } from 'lucide-react';
import { ledgerApi } from '@/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { apiErrorMessage } from '@/lib/bills';
import PartyStatementDialog from '../shared/PartyStatementDialog';

const npr = (v) => `NPR ${Number(v || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

// Under Accounts Payable / Receivable: who it is made of — each vendor /
// client with what is owed, plus anything not tied to one, adding up to the
// account. Searchable (server side, so it stays quick with many parties).
export default function PartyBreakdown({ account, onClose }) {
  const { t } = useTranslation();
  const [q, setQ] = useState('');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [statementFor, setStatementFor] = useState(null);

  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      ledgerApi.accounts.parties(account.id, q.trim() || undefined)
        .then((res) => { if (live) { setData(res.data); setError(''); } })
        .catch((err) => { if (live) setError(apiErrorMessage(err, t('ledger.breakdownFailed', { defaultValue: 'Could not load the breakdown' }))); });
    }, q ? 300 : 0);
    return () => { live = false; clearTimeout(timer); };
  }, [account.id, q]);

  const isVendor = data ? data.kind === 'vendor' : account.account_name === 'Accounts Payable';
  const title = isVendor
    ? t('ledger.payableByVendor', { defaultValue: 'Accounts Payable — by vendor' })
    : t('ledger.receivableByClient', { defaultValue: 'Accounts Receivable — by client' });

  return (
    <div className="mt-4 rounded-xl border bg-card p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">{title}</h3>
        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <Input className="h-8 w-56 pl-8 text-sm" value={q} onChange={(e) => setQ(e.target.value)}
              placeholder={isVendor ? t('ledger.searchVendor', { defaultValue: 'Search vendor…' }) : t('ledger.searchClient', { defaultValue: 'Search client…' })} />
          </div>
          <Button variant="ghost" size="icon" className="h-8 w-8" onClick={onClose}><X className="h-4 w-4" /></Button>
        </div>
      </div>

      {error ? (
        <p className="text-sm text-destructive">{error}</p>
      ) : !data ? (
        <p className="py-4 text-center text-sm text-muted-foreground">{t('ledger.loading', { defaultValue: 'Loading…' })}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[480px] text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-muted-foreground">
                <th className="py-2 pr-3 font-medium">{isVendor ? t('ledger.vendor', { defaultValue: 'Vendor' }) : t('ledger.client', { defaultValue: 'Client' })}</th>
                <th className="py-2 pr-3 font-medium">{t('ledger.phone', { defaultValue: 'Phone' })}</th>
                <th className="py-2 pr-3 text-right font-medium">{isVendor ? t('ledger.weOwe', { defaultValue: 'We owe' }) : t('ledger.owesUs', { defaultValue: 'Owes us' })}</th>
                <th className="py-2" />
              </tr>
            </thead>
            <tbody>
              {data.parties.length === 0 && (
                <tr><td colSpan={4} className="py-3 text-center text-muted-foreground">
                  {q ? t('ledger.noPartyMatch', { defaultValue: 'No one matches.' }) : t('ledger.nobodyOwes', { defaultValue: 'Nothing owed by anyone.' })}
                </td></tr>
              )}
              {data.parties.map((p) => (
                <tr key={p.id} className="border-b last:border-0">
                  <td className="py-2 pr-3 font-medium">{p.name}</td>
                  <td className="py-2 pr-3 text-muted-foreground">{p.phone || '—'}</td>
                  <td className="py-2 pr-3 text-right font-mono">{npr(p.balance)}</td>
                  <td className="py-2 text-right">
                    <Button variant="outline" size="sm" className="h-7 gap-1 text-xs" onClick={() => setStatementFor(p)}>
                      <FileText className="h-3 w-3" />{t('ledger.statement', { defaultValue: 'Statement' })}
                    </Button>
                  </td>
                </tr>
              ))}
              {!q && Math.abs(data.notLinked) > 0.005 && (
                <tr className="border-b text-muted-foreground">
                  <td className="py-2 pr-3 italic" colSpan={2}>
                    {isVendor
                      ? t('ledger.notLinkedVendor', { defaultValue: 'Not tied to a vendor (e.g. pending expenses from Transactions)' })
                      : t('ledger.notLinkedClient', { defaultValue: 'Not tied to a client (e.g. pending income from Transactions)' })}
                  </td>
                  <td className="py-2 pr-3 text-right font-mono">{npr(data.notLinked)}</td>
                  <td />
                </tr>
              )}
              {!q && (
                <tr className="font-semibold">
                  <td className="py-2 pr-3" colSpan={2}>{t('ledger.totalEqualsAccount', { defaultValue: 'Total (= the account balance)' })}</td>
                  <td className="py-2 pr-3 text-right font-mono">{npr(data.total)}</td>
                  <td />
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      <PartyStatementDialog
        kind={isVendor ? 'vendor' : 'client'}
        party={statementFor}
        open={!!statementFor}
        onOpenChange={(o) => { if (!o) setStatementFor(null); }}
      />
    </div>
  );
}
