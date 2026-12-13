import { useTranslation } from 'react-i18next';
import { Paperclip } from 'lucide-react';
import { Label } from '@/components/ui/label';
import { FileAttachmentZone } from '@/components/ui/file-attachment-zone';
import { fileUrl } from '@/lib/fileUrl';

// Proof of a payment (QR screenshot, cheque photo, deposit slip), kept on the
// payment itself — separate from the bill's own documents.
export function PaymentProofInput({ files, onChange, received = false }) {
  const { t } = useTranslation();
  return (
    <div>
      <Label className="text-xs">{t('bills.paymentProof', { defaultValue: 'Payment proof' })} <span className="text-muted-foreground">({t('bills.optional', { defaultValue: 'optional' })})</span></Label>
      <FileAttachmentZone
        files={files || []}
        onChange={onChange}
        maxFiles={5}
        label={received
          ? t('bills.paymentProofHintReceived', { defaultValue: 'QR screenshot, cheque photo or deposit slip' })
          : t('bills.paymentProofHint', { defaultValue: 'QR screenshot, cheque photo or transfer slip' })}
        className="mt-1"
      />
    </div>
  );
}

// 📎 links to a payment's proof (payment history).
// `title`: what the files are (default: payment proof).
export function PaymentProofLinks({ files, title }) {
  const { t } = useTranslation();
  if (!Array.isArray(files) || files.length === 0) return null;
  const label = title || t('bills.viewPaymentProof', { defaultValue: 'View payment proof' });
  return (
    <span className="inline-flex items-center gap-1 shrink-0">
      {files.map((f, i) => (
        <a key={i} href={fileUrl(typeof f === 'string' ? f : f?.url)} target="_blank" rel="noopener noreferrer"
          title={label}
          aria-label={label}
          className="inline-flex items-center text-primary hover:underline" onClick={(e) => e.stopPropagation()}>
          <Paperclip className="w-3.5 h-3.5" />{files.length > 1 ? <span className="text-[10px]">{i + 1}</span> : null}
        </a>
      ))}
    </span>
  );
}

// Upload results ({ url, … }) → the paths the server keeps.
export const proofUrls = (files) => (Array.isArray(files) ? files.map((f) => (typeof f === 'string' ? f : f?.url)).filter(Boolean) : []);
