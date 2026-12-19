import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Mail, Paperclip } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '@/components/ui/dialog';

// Email a saved bill or quotation to the customer. The parent's onSend({ to,
// note, setStage }) makes the PDF and calls the API; it returns true when sent.
// stage: 'pdf' (making the PDF) → 'send' (sending).
export default function EmailDocumentDialog({ open, onClose, title, defaultTo = '', hint, onSend }) {
  const { t } = useTranslation();
  const [to, setTo] = useState('');
  const [note, setNote] = useState('');
  const [stage, setStage] = useState(null);

  useEffect(() => {
    if (open) { setTo(defaultTo || ''); setNote(''); setStage(null); }
  }, [open, defaultTo]);

  const busy = !!stage;
  async function submit(e) {
    e.preventDefault();
    if (!to.trim() || busy) return;
    setStage('pdf');
    try {
      const ok = await onSend({ to: to.trim(), note: note.trim() || undefined, setStage });
      if (ok) onClose();
    } finally {
      setStage(null);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><Mail className="w-4 h-4" />{title}</DialogTitle>
        </DialogHeader>
        <form className="space-y-3" onSubmit={submit}>
          <div>
            <Label>{t('sales.emailTo', { defaultValue: 'Send to' })} *</Label>
            <Input type="email" name="doc-email-to" autoComplete="off" value={to} placeholder="client@example.com"
              onChange={(e) => setTo(e.target.value)} autoFocus />
            {!defaultTo && <p className="text-xs text-muted-foreground mt-1">{t('sales.emailNoSaved', { defaultValue: 'No email saved for this client. Add it in Clients to fill it in next time.' })}</p>}
          </div>
          <div>
            <Label>{t('sales.emailNote', { defaultValue: 'Message' })} <span className="text-xs text-muted-foreground">{t('sales.optional', { defaultValue: '(optional)' })}</span></Label>
            <textarea className="w-full min-h-[70px] rounded-md border border-input bg-transparent px-3 py-2 text-sm" maxLength={1000}
              value={note} onChange={(e) => setNote(e.target.value)}
              placeholder={t('sales.emailNotePlaceholder', { defaultValue: 'e.g. Thank you for your business.' })} />
          </div>
          <p className="text-xs text-muted-foreground flex gap-1.5"><Paperclip className="w-3.5 h-3.5 shrink-0 mt-0.5" />{hint}</p>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>{t('sales.cancel', { defaultValue: 'Cancel' })}</Button>
            <Button type="submit" disabled={busy || !to.trim()} className="gap-2">
              <Mail className="w-4 h-4" />
              {stage === 'pdf' ? t('email.makingPdf', { defaultValue: 'Making the PDF…' })
                : stage === 'send' ? t('sales.sending', { defaultValue: 'Sending…' })
                : t('sales.send', { defaultValue: 'Send' })}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
