import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { LifeBuoy } from 'lucide-react';
import { supportApi } from '@/api';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { FileAttachmentZone } from '@/components/ui/file-attachment-zone';
import { attachmentUrls } from '@/lib/attachments';
import { reasonOk, MIN_REASON, REQUEST_DURATIONS } from '@/lib/supportAccess';

// The client's ADMIN asks GeoInfosys for help. Sending it is the permission:
// when GeoInfosys accepts, they can view and fix the data for the chosen
// time; when they mark it solved, access turns off again.
export default function GetHelpDialog({ open, onClose }) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [problem, setProblem] = useState('');
  const [files, setFiles] = useState([]);
  const [duration, setDuration] = useState('24h');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) { setProblem(''); setFiles([]); setDuration('24h'); setBusy(false); }
  }, [open]);

  async function send(e) {
    e.preventDefault();
    if (!reasonOk(problem)) return;
    setBusy(true);
    try {
      await supportApi.askHelp({ problem: problem.trim(), duration, files: attachmentUrls(files) });
      ['support-help', 'support-history'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
      toast.success(t('help.sent', { defaultValue: 'Sent. GeoInfosys support is told at once. You get a notification when they start helping.' }));
      onClose();
    } catch (err) {
      toast.error(err?.response?.data?.message || t('help.sendFailed', { defaultValue: 'Could not send your request' }));
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o && !busy) onClose(); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><LifeBuoy className="w-4 h-4" />{t('help.title', { defaultValue: 'Get help from GeoInfosys' })}</DialogTitle>
          <DialogDescription>
            {t('help.explain', { defaultValue: 'When GeoInfosys accepts your request, they can view and fix your data for the time you choose. Every page they open is recorded. Access turns off when they mark it solved.' })}
          </DialogDescription>
        </DialogHeader>
        <form className="space-y-3" onSubmit={send}>
          <div>
            <Label>{t('help.problem', { defaultValue: 'What is the problem?' })} *</Label>
            <textarea className="w-full min-h-[100px] rounded-md border border-input bg-transparent px-3 py-2 text-sm" maxLength={2000}
              value={problem} onChange={(e) => setProblem(e.target.value)} autoFocus
              placeholder={t('help.problemPlaceholder', { defaultValue: 'e.g. Trial balance is not matching after the last purchase bill' })} />
            {problem && !reasonOk(problem) && (
              <p className="text-xs text-muted-foreground mt-1">{t('support.reasonShort', { defaultValue: 'At least {{n}} characters.', n: MIN_REASON })}</p>
            )}
          </div>
          <div>
            <Label>{t('help.screenshots', { defaultValue: 'Screenshots (optional)' })}</Label>
            <FileAttachmentZone files={files} onChange={setFiles} maxFiles={5}
              label={t('help.screenshotsHint', { defaultValue: 'Add a screenshot of the problem' })} />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm text-muted-foreground">{t('help.howLong', { defaultValue: 'GeoInfosys may view and fix for:' })}</span>
            {REQUEST_DURATIONS.map((d) => (
              <Button key={d} type="button" size="sm" variant={duration === d ? 'default' : 'outline'} onClick={() => setDuration(d)}>
                {d === '7d' ? t('support.dur7d', { defaultValue: '7 days' }) : t('support.dur24h', { defaultValue: '24 hours' })}
              </Button>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">{t('help.timeNote', { defaultValue: 'The time starts when GeoInfosys accepts your request.' })}</p>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>{t('sales.cancel', { defaultValue: 'Cancel' })}</Button>
            <Button type="submit" disabled={!reasonOk(problem) || busy}>
              {busy ? t('help.sending', { defaultValue: 'Sending…' }) : t('help.send', { defaultValue: 'Send to GeoInfosys' })}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
