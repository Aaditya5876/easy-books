import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';

// Required fields a form still needs, shown in red when Save is pressed.
//   const req = useRequiredFields();
//   <Input aria-invalid={req.invalid('name', !form.name.trim())} />
//   <RequiredNote show={req.invalid('name', !form.name.trim())} />
//   on save: if (!req.check({ name: !form.name.trim(), date: !form.date })) return;
// Nothing is red until the first Save; after that a field turns back to
// normal as soon as it is filled. reset() when the form opens again.
export function useRequiredFields() {
  const { t } = useTranslation();
  const [shown, setShown] = useState(false);

  // missing: { key: true when that field is empty }. True = all filled.
  function check(missing) {
    const empty = Object.keys(missing).filter((k) => missing[k]);
    if (empty.length === 0) return true;
    setShown(true);
    toast.error(t('common.fillRequired', { defaultValue: 'Fill in the fields marked in red' }));
    // After React paints the red borders: bring the first one into view.
    setTimeout(() => {
      const first = document.querySelector('[aria-invalid="true"], [data-required-invalid="true"]');
      first?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      if (first && typeof first.focus === 'function') first.focus({ preventScroll: true });
    }, 0);
    return false;
  }

  return {
    shown,
    check,
    invalid: (_key, isEmpty) => (shown && !!isEmpty) || undefined,
    reset: () => setShown(false),
  };
}

// The small red "Required" under a field.
export function RequiredNote({ show }) {
  const { t } = useTranslation();
  if (!show) return null;
  return <p className="mt-0.5 text-[11px] text-red-500">{t('common.required', { defaultValue: 'Required' })}</p>;
}

// Bill lines that need a name: a line with a price but no description, or the
// first item when the bill has no named line at all.
//   items: [{ description, unit_price }], labor: [{ description, amount }]
export function missingLines(items = [], labor = []) {
  const named = (l) => String(l.description || '').trim() !== '';
  const none = !items.some(named) && !labor.some((l) => named(l) && Number(l.amount) > 0);
  const itemFlags = items.map((it, i) => (!named(it) && Number(it.unit_price) > 0) || (none && i === 0));
  const laborFlags = labor.map((l) => !named(l) && Number(l.amount) > 0);
  return { items: itemFlags, labor: laborFlags, any: itemFlags.some(Boolean) || laborFlags.some(Boolean) };
}
