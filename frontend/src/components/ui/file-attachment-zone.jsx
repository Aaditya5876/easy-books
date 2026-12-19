import { useState, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { uploadApi } from '@/api';
import { Paperclip, X, FileText, Image, Upload, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { toast } from 'sonner';
import { fileUrl } from '@/lib/fileUrl';
import { asAttachment } from '@/lib/attachments';

// FileAttachmentZone: Drag-and-drop or click-to-upload zone
// Props:
//   files: array of upload results { url, originalName, size, mimeType }, or
//          plain urls of files already saved on the record — controlled
//   onChange: (files) => void — called with updated files array
//   maxFiles?: number (default 5)
//   label?: string (default "Attach Files")
export function FileAttachmentZone({ files: given = [], onChange, maxFiles = 5, label, className }) {
  const { t } = useTranslation();
  // A saved file (plain url) carries only its stored name (company + random id):
  // show "Saved file 1.pdf" instead.
  const files = (given || []).map((f, i) => (typeof f === 'string'
    ? { ...asAttachment(f), originalName: `${t('files.savedFile', { defaultValue: 'Saved file {{n}}', n: i + 1 })}${(f.match(/\.[a-z0-9]+$/i) || [''])[0]}` }
    : f));
  const [isDragging, setIsDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const inputRef = useRef(null);

  async function handleFiles(fileList) {
    if (uploading || files.length >= maxFiles) return;
    const toUpload = Array.from(fileList).slice(0, maxFiles - files.length);
    setUploading(true);
    try {
      const results = await Promise.all(toUpload.map(f => uploadApi.upload(f).then(r => r.data)));
      onChange([...files, ...results]);
    } catch (e) {
      // Say so instead of attaching a browser-only blob: URL — that looked like
      // success but was never stored, so the attachment was silently lost.
      toast.error(e?.response?.data?.message || t('files.uploadFailed', { defaultValue: 'Could not upload the file. Please try again.' }));
    } finally {
      setUploading(false);
    }
  }

  function removeFile(idx) {
    onChange(files.filter((_, i) => i !== idx));
  }

  const isImage = (f) => f.mimeType?.startsWith('image/') || /\.(jpg|jpeg|png|gif|webp)$/i.test(f.name || f.originalName || '');

  return (
    <div className={cn("space-y-2", className)}>
      <div
        onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={(e) => { e.preventDefault(); setIsDragging(false); handleFiles(e.dataTransfer.files); }}
        onClick={() => inputRef.current?.click()}
        className={cn(
          "border-2 border-dashed rounded-lg p-4 flex flex-col items-center gap-2 cursor-pointer transition-colors",
          isDragging ? "border-primary bg-primary/5" : "border-border hover:border-primary/50 hover:bg-muted/30",
          uploading && "opacity-60 pointer-events-none"
        )}
      >
        <input
          ref={inputRef}
          type="file"
          multiple
          accept="image/*,.pdf,.doc,.docx,.xlsx,.xls"
          className="hidden"
          onChange={(e) => handleFiles(e.target.files)}
        />
        {uploading ? (
          <><Loader2 className="w-5 h-5 animate-spin text-primary" /><span className="text-xs text-muted-foreground">{t('files.uploading', { defaultValue: 'Uploading…' })}</span></>
        ) : (
          <><Upload className="w-5 h-5 text-muted-foreground" /><span className="text-xs text-muted-foreground text-center">{label || t('files.attach', { defaultValue: 'Attach files' })} · {t('files.dropOrClick', { defaultValue: 'drag & drop or click · max {{count}} files', count: maxFiles })}</span></>
        )}
      </div>

      {files.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {files.map((f, i) => (
            <div key={i} className="flex items-center gap-1.5 bg-muted rounded-md px-2 py-1 text-xs max-w-[200px]">
              {isImage(f) ? <Image className="w-3 h-3 text-blue-500 shrink-0" /> : <FileText className="w-3 h-3 text-orange-500 shrink-0" />}
              <a href={fileUrl(f.url)} target="_blank" rel="noopener noreferrer" className="truncate hover:underline text-foreground" title={f.name || f.originalName}>{f.name || f.originalName}</a>
              <button type="button" aria-label={t('files.remove', { defaultValue: 'Remove file' })} onClick={(e) => { e.stopPropagation(); removeFile(i); }} className="text-muted-foreground hover:text-destructive shrink-0">
                <X className="w-3 h-3" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
