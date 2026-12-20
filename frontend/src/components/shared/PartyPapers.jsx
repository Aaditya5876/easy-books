import { useTranslation } from 'react-i18next';
import { Label } from '@/components/ui/label';
import { FileAttachmentZone } from '@/components/ui/file-attachment-zone';

// A client's or vendor's papers (PAN/VAT certificate, agreement…), filed in
// Memo → Supporting Documents with the party.
export function PartyPapersField({ files, onChange }) {
  const { t } = useTranslation();
  return (
    <div className="space-y-1">
      <Label className="text-xs font-medium">
        {t('parties.papers', { defaultValue: 'Papers' })} <span className="text-muted-foreground font-normal">({t('parties.optional', { defaultValue: 'optional' })})</span>
      </Label>
      <FileAttachmentZone
        files={files || []}
        onChange={onChange}
        maxFiles={10}
        label={t('parties.papersHint', { defaultValue: 'PAN/VAT certificate, agreement…' })}
      />
      <p className="text-[11px] text-muted-foreground">{t('parties.papersMemoNote', { defaultValue: 'Saved in Memo → Supporting Documents.' })}</p>
    </div>
  );
}
