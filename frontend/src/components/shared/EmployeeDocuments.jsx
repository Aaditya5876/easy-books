import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Lock, X, FileText } from 'lucide-react';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { FileAttachmentZone } from '@/components/ui/file-attachment-zone';
import { fileUrl } from '@/lib/fileUrl';
import { EMPLOYEE_DOC_TYPES, fileName } from '@/lib/attachments';

const MAX_PAPERS = 10;

export function useEmployeeDocLabels() {
  const { t } = useTranslation();
  return {
    citizenship: t('employees.docCitizenship', { defaultValue: 'Citizenship' }),
    pan: t('employees.docPan', { defaultValue: 'PAN card' }),
    cv: t('employees.docCv', { defaultValue: 'CV / Resume' }),
    appointment: t('employees.docAppointment', { defaultValue: 'Appointment letter' }),
    contract: t('employees.docContract', { defaultValue: 'Contract' }),
    certificate: t('employees.docCertificate', { defaultValue: 'Certificate' }),
    other: t('employees.docOther', { defaultValue: 'Other' }),
  };
}

// An employee's private papers: kept on the employee only (not in Memo), seen
// by admins, accountants and HR staff. Pick what the paper is, then upload it.
export function EmployeeDocumentsSection({ docs = [], onChange }) {
  const { t } = useTranslation();
  const labels = useEmployeeDocLabels();
  const [type, setType] = useState('citizenship');
  const list = Array.isArray(docs) ? docs : [];
  const left = MAX_PAPERS - list.length;

  const setTypeAt = (i, v) => onChange(list.map((d, j) => (j === i ? { ...d, type: v } : d)));
  const removeAt = (i) => onChange(list.filter((_, j) => j !== i));

  return (
    <div className="space-y-2 mt-4">
      <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground flex items-center gap-1.5 border-b pb-1.5">
        <Lock className="w-3.5 h-3.5" />{t('employees.documents', { defaultValue: 'Documents' })}
        <span className="normal-case font-normal tracking-normal">· {t('employees.documentsPrivate', { defaultValue: 'private — not in Memo' })}</span>
      </h4>

      {list.length > 0 && (
        <ul className="space-y-1.5">
          {list.map((d, i) => (
            <li key={`${d.url}-${i}`} className="flex items-center gap-2 text-xs">
              <Select value={d.type} onValueChange={(v) => setTypeAt(i, v)}>
                <SelectTrigger className="h-7 w-40 text-xs"><SelectValue /></SelectTrigger>
                <SelectContent>{EMPLOYEE_DOC_TYPES.map((k) => <SelectItem key={k} value={k}>{labels[k]}</SelectItem>)}</SelectContent>
              </Select>
              <FileText className="w-3.5 h-3.5 text-muted-foreground shrink-0" />
              <a href={fileUrl(d.url)} target="_blank" rel="noopener noreferrer" className="truncate text-primary hover:underline">{fileName(d)}</a>
              <button type="button" aria-label={t('files.remove', { defaultValue: 'Remove file' })} onClick={() => removeAt(i)}
                className="ml-auto text-muted-foreground hover:text-destructive"><X className="w-3.5 h-3.5" /></button>
            </li>
          ))}
        </ul>
      )}

      {left > 0 && (
        <div className="grid grid-cols-[10rem_1fr] gap-2 items-start">
          <div className="space-y-1">
            <Label className="text-[11px] text-muted-foreground">{t('employees.docType', { defaultValue: 'Paper' })}</Label>
            <Select value={type} onValueChange={setType}>
              <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>{EMPLOYEE_DOC_TYPES.map((k) => <SelectItem key={k} value={k}>{labels[k]}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <FileAttachmentZone
            files={[]}
            maxFiles={left}
            label={t('employees.uploadDoc', { defaultValue: 'Upload {{paper}}', paper: labels[type] })}
            onChange={(files) => onChange([...list, ...files.map((f) => ({ url: f.url, type, name: f.originalName || null }))])}
          />
        </div>
      )}
    </div>
  );
}
