import { useState, useRef, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Plus, Printer, Share2, Save, X, Minus, Eye, EyeOff, Search } from 'lucide-react';
import { ledgerApi } from '@/api';
import { formatDate } from '@/lib/utils';
import DataTable from '../shared/DataTable';

const PAGE_SIZE = 100;

// Debit-normal accounts (assets, expenses) grow with debits; the rest with credits.
const isDebitNormal = (type) => ['ASSET', 'EXPENSE'].includes(String(type || '').toUpperCase());

export default function FloatingAccountDetail({ account, refreshKey, onClose, showNewEntry, setShowNewEntry, newEntry, setNewEntry, createEntry, allAccounts = [], onToggleHidden }) {
  const { t } = useTranslation();
  const [pos, setPos] = useState({ x: window.innerWidth / 2 - 480, y: 60 });
  const [minimized, setMinimized] = useState(false);
  const dragging = useRef(false);
  const offset = useRef({ x: 0, y: 0 });
  // This account's own entries — all of them, newest first, paged and
  // searchable by party or description (server side).
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [result, setResult] = useState({ entries: [], total: 0 });
  const [loadingEntries, setLoadingEntries] = useState(true);

  useEffect(() => { setPage(1); }, [account.id, q]);
  useEffect(() => {
    let live = true;
    setLoadingEntries(true);
    const timer = setTimeout(() => {
      ledgerApi.accounts.entries(account.id, { q: q.trim() || undefined, page, pageSize: PAGE_SIZE })
        .then((res) => { if (live) setResult(res.data); })
        .catch(() => { if (live) setResult({ entries: [], total: 0 }); })
        .finally(() => { if (live) setLoadingEntries(false); });
    }, q ? 300 : 0);
    return () => { live = false; clearTimeout(timer); };
  }, [account.id, q, page, refreshKey]);

  const entries = result.entries.map((e) => ({
    ...e, date_ad: e.dateAd, date_bs: e.dateBs, party_name: e.partyName, document_number: e.documentNumber,
    debit: Number(e.debit) || 0, credit: Number(e.credit) || 0, balance: Number(e.balance) || 0,
  }));
  const pages = Math.max(1, Math.ceil((result.total || 0) / PAGE_SIZE));

  useEffect(() => {
    const onMove = (e) => {
      if (!dragging.current) return;
      setPos({ x: e.clientX - offset.current.x, y: e.clientY - offset.current.y });
    };
    const onUp = () => { dragging.current = false; };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => { window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); };
  }, []);

  const onDragStart = (e) => {
    dragging.current = true;
    offset.current = { x: e.clientX - pos.x, y: e.clientY - pos.y };
  };

  const entryColumns = [
    { key: 'date_ad', label: 'Date (AD)', render: (row) => (
      <div>
        <div className="text-xs">{row.date_ad ? formatDate(row.date_ad) : '-'}</div>
        <div className="text-xs text-muted-foreground">{row.date_bs || ''}</div>
      </div>
    )},
    { key: 'party_name', label: t('ledger.colParty', { defaultValue: 'Party' }), render: (row) => (
      row.party_name ? <span className="text-xs font-medium">{row.party_name}</span> : <span className="text-xs text-muted-foreground">—</span>
    )},
    { key: 'document_number', label: t('ledger.colBillNo', { defaultValue: 'Bill / Ref' }), render: (row) => (
      row.document_number ? <span className="text-xs font-mono text-muted-foreground">{row.document_number}</span> : null
    )},
    { key: 'description', label: t('ledger.colDescription', { defaultValue: 'Description' }), render: (row) => <span className="text-xs">{row.description}</span> },
    { key: 'debit', label: 'Debit', render: (row) => (
      row.debit ? <span className="text-red-600 font-mono text-xs">NPR {row.debit.toLocaleString()}</span> : null
    )},
    { key: 'credit', label: 'Credit', render: (row) => (
      row.credit ? <span className="text-green-600 font-mono text-xs">NPR {row.credit.toLocaleString()}</span> : null
    )},
    { key: 'balance', label: 'Balance', render: (row) => (
      <span className="font-mono text-xs font-medium">NPR {Math.abs(row.balance || 0).toLocaleString()}</span>
    )},
  ];

  return (
    <div
      className="fixed z-50 bg-background border border-border rounded-xl shadow-2xl flex flex-col"
      style={{ left: pos.x, top: pos.y, width: 900, maxHeight: minimized ? 'auto' : '85vh' }}
    >
      {/* Title Bar */}
      <div
        className="flex items-center justify-between px-4 py-3 bg-primary text-primary-foreground rounded-t-xl cursor-move select-none"
        onMouseDown={onDragStart}
      >
        <div className="flex items-center gap-3">
          <span className="font-semibold text-sm">{account.account_name}</span>
          {account.contact_name && (
            <span className="text-xs opacity-70">{account.contact_name} · {account.contact_phone}</span>
          )}
        </div>
        <div className="flex items-center gap-1">
          <Button variant="ghost" size="icon" className="h-6 w-6 text-primary-foreground hover:bg-primary-foreground/20" onClick={() => setMinimized(m => !m)}>
            <Minus className="w-3 h-3" />
          </Button>
          <Button variant="ghost" size="icon" className="h-6 w-6 text-primary-foreground hover:bg-primary-foreground/20" onClick={onClose}>
            <X className="w-3 h-3" />
          </Button>
        </div>
      </div>

      {!minimized && (
        <div className="flex flex-col overflow-hidden flex-1">
          {/* Action Buttons */}
          <div className="flex items-center justify-between px-4 py-2 border-b border-border">
            <div className="flex gap-2">
              <Button variant="outline" size="sm"><Save className="w-3 h-3 mr-1" />Save</Button>
              <Button variant="outline" size="sm"><Share2 className="w-3 h-3 mr-1" />Share</Button>
              <Button variant="outline" size="sm"><Printer className="w-3 h-3 mr-1" />Print</Button>
              {onToggleHidden && (
                <Button variant="outline" size="sm" className={account.isHidden ? 'text-amber-600' : ''} onClick={onToggleHidden}>
                  {account.isHidden
                    ? <><Eye className="w-3 h-3 mr-1" />{t('ledger.unhideAccount', { defaultValue: 'Unhide Account' })}</>
                    : <><EyeOff className="w-3 h-3 mr-1" />{t('ledger.hideAccount', { defaultValue: 'Hide Account' })}</>}
                </Button>
              )}
            </div>
            <Button size="sm" onClick={() => setShowNewEntry(true)}><Plus className="w-3 h-3 mr-1" />New Entry</Button>
          </div>

          {/* Stats */}
          <div className="grid grid-cols-3 gap-3 px-4 py-3 border-b border-border">
            <div className="bg-secondary rounded-lg p-3 text-center">
              <p className="text-xs text-muted-foreground">Opening Balance</p>
              <p className="text-lg font-bold">NPR {(account.opening_balance || 0).toLocaleString()}</p>
            </div>
            <div className="bg-secondary rounded-lg p-3 text-center">
              <p className="text-xs text-muted-foreground">Current Balance</p>
              <p className="text-lg font-bold">NPR {Math.abs(account.current_balance || 0).toLocaleString()}</p>
              {/* Which side the balance is on: assets/expenses grow with debits, the rest with credits. */}
              <p className="text-xs font-medium mt-0.5 text-muted-foreground">
                {((account.current_balance || 0) >= 0) === isDebitNormal(account.account_type)
                  ? t('ledger.debitBalance', { defaultValue: 'Debit (Dr) balance' })
                  : t('ledger.creditBalance', { defaultValue: 'Credit (Cr) balance' })}
              </p>
            </div>
            <div className="bg-secondary rounded-lg p-3 text-center">
              <p className="text-xs text-muted-foreground">Transactions</p>
              <p className="text-lg font-bold">{result.total || 0}</p>
            </div>
          </div>

          {/* Table */}
          <div className="flex-1 overflow-y-auto px-4 py-3">
            <div className="relative mb-2 w-72 max-w-full">
              <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input className="h-8 pl-8 text-sm" value={q} onChange={(e) => setQ(e.target.value)}
                placeholder={t('ledger.searchEntries', { defaultValue: 'Search party or description…' })} />
            </div>
            {loadingEntries && entries.length === 0
              ? <p className="py-6 text-center text-sm text-muted-foreground">{t('ledger.loading', { defaultValue: 'Loading…' })}</p>
              : <DataTable columns={entryColumns} data={entries} emptyMessage={q ? t('ledger.noEntryMatch', { defaultValue: 'No entries match.' }) : t('ledger.noEntriesYet', { defaultValue: 'No entries yet' })} />}
            {pages > 1 && (
              <div className="mt-2 flex items-center justify-end gap-2 text-xs text-muted-foreground">
                <Button variant="outline" size="sm" className="h-7" disabled={page <= 1} onClick={() => setPage(p => p - 1)}>{t('ledger.newer', { defaultValue: 'Newer' })}</Button>
                <span>{t('ledger.pageOf', { page, pages, defaultValue: 'Page {{page}} of {{pages}}' })}</span>
                <Button variant="outline" size="sm" className="h-7" disabled={page >= pages} onClick={() => setPage(p => p + 1)}>{t('ledger.older', { defaultValue: 'Older' })}</Button>
              </div>
            )}

            {/* New Entry Form */}
            {showNewEntry && (
              <div className="mt-4 p-4 border border-border rounded-lg bg-secondary/50">
                <h4 className="text-sm font-semibold mb-3">New Entry</h4>
                <p className="text-xs text-muted-foreground mb-3">
                  Double-entry bookkeeping: pick the other account this amount moves to/from — the system posts both sides and keeps balances correct automatically.
                </p>
                <div className="grid grid-cols-3 gap-3">
                  <div>
                    <Label>Date *</Label>
                    <Input type="date" value={newEntry.date_ad} onChange={e => setNewEntry({ ...newEntry, date_ad: e.target.value })} />
                  </div>
                  <div className="col-span-2">
                    <Label>Description *</Label>
                    <Input value={newEntry.description} onChange={e => setNewEntry({ ...newEntry, description: e.target.value })} />
                  </div>
                  <div>
                    <Label>Debit (NPR)</Label>
                    <Input type="number" value={newEntry.debit} onChange={e => setNewEntry({ ...newEntry, debit: parseFloat(e.target.value) || 0, credit: 0 })} />
                  </div>
                  <div>
                    <Label>Credit (NPR)</Label>
                    <Input type="number" value={newEntry.credit} onChange={e => setNewEntry({ ...newEntry, credit: parseFloat(e.target.value) || 0, debit: 0 })} />
                  </div>
                  <div>
                    <Label>Contra Account *</Label>
                    <Select value={newEntry.contra_account_id} onValueChange={v => setNewEntry({ ...newEntry, contra_account_id: v })}>
                      <SelectTrigger><SelectValue placeholder="Other side of entry…" /></SelectTrigger>
                      <SelectContent>
                        {allAccounts.filter(a => a.id !== account.id).map(a => (
                          <SelectItem key={a.id} value={a.id}>{a.account_name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="col-span-3">
                    <Label>Reference No. (optional)</Label>
                    <Input value={newEntry.reference_id} onChange={e => setNewEntry({ ...newEntry, reference_id: e.target.value })} placeholder="e.g. INV-001" />
                  </div>
                </div>
                <div className="flex gap-2 mt-3">
                  <Button size="sm" onClick={createEntry} disabled={!newEntry.description || !newEntry.contra_account_id || (!newEntry.debit && !newEntry.credit)}>Save Entry</Button>
                  <Button size="sm" variant="outline" onClick={() => setShowNewEntry(false)}>Cancel</Button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}