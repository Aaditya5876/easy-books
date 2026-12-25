import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Info } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { tipText } from '@/lib/moneyTips';
import { cn } from '@/lib/utils';

// A small ⓘ beside a label that explains what an action does to money or tax.
// Opens on hover (desktop) and on tap or keyboard (mobile, screen readers).
// `tip` = a name from lib/moneyTips.js; `text` = an explicit translated text.
export default function InfoTip({ tip, text, className, side = 'top' }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const body = text || tipText(t, tip);
  if (!body) return null;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={t('tips.moreInfo', { defaultValue: 'More information' })}
          className={cn('inline-flex h-4 w-4 items-center justify-center rounded-full align-middle text-muted-foreground hover:text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-ring', className)}
          // Hover only for a real mouse: a tap on a phone also fires a mouse
          // enter, which would open the tip just before the click closes it.
          onPointerEnter={(e) => { if (e.pointerType === 'mouse') setOpen(true); }}
          onPointerLeave={(e) => { if (e.pointerType === 'mouse') setOpen(false); }}
          onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen((o) => !o); }}
        >
          <Info className="h-3.5 w-3.5" />
        </button>
      </PopoverTrigger>
      <PopoverContent side={side} className="w-72 p-3 text-xs leading-relaxed" onOpenAutoFocus={(e) => e.preventDefault()}>
        {body}
      </PopoverContent>
    </Popover>
  );
}
