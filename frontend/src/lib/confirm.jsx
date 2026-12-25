import { useState, useEffect } from 'react';
import { Textarea } from '@/components/ui/textarea';
import {
  AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogFooter,
  AlertDialogTitle, AlertDialogDescription, AlertDialogAction, AlertDialogCancel,
} from '@/components/ui/alert-dialog';

let listener = null;

/**
 * Promise-based replacement for window.confirm(). Usage:
 *   if (!(await confirm({ title: 'Remove user?', description: '...' }))) return;
 * Accepts a plain string too: confirm('Delete this item?')
 */
export function confirm(options) {
  const opts = typeof options === 'string' ? { description: options } : options;
  return new Promise((resolve) => {
    if (!listener) {
      resolve(window.confirm(opts.description || opts.title || 'Are you sure?'));
      return;
    }
    listener({ ...opts, resolve });
  });
}

/**
 * confirm() that also asks why (cancelling a bill / note: the reason is kept
 * on the record). Resolves to the trimmed reason, or null when dismissed.
 * The confirm button stays disabled until a reason is typed.
 *   const reason = await askReason({ title: 'Cancel bill?', reasonLabel: 'Why?' });
 */
export function askReason(options) {
  return new Promise((resolve) => {
    if (!listener) {
      const r = window.prompt(options.reasonLabel || options.title || 'Reason');
      resolve(r && r.trim() ? r.trim() : null);
      return;
    }
    listener({ ...options, withReason: true, resolve });
  });
}

/**
 * Single-button informational popup (no Cancel) built on the same dialog —
 * for messages that need more visibility than a corner toast, e.g. "contact
 * GeoInfosys" errors. Usage: await alertPopup({ title: '...', description: '...' })
 * Accepts a plain string too: alertPopup('Something happened')
 */
export function alertPopup(options) {
  const opts = typeof options === 'string' ? { description: options } : options;
  return new Promise((resolve) => {
    if (!listener) {
      window.alert(opts.description || opts.title || '');
      resolve(true);
      return;
    }
    listener({ ...opts, alertOnly: true, resolve });
  });
}

export function ConfirmDialogHost() {
  const [state, setState] = useState(null);
  const [reason, setReason] = useState('');

  useEffect(() => {
    listener = (next) => { setReason(''); setState(next); };
    return () => { listener = null; };
  }, []);

  function close(result) {
    if (state?.withReason) state.resolve(result ? reason.trim() : null);
    else state?.resolve(result);
    setState(null);
  }
  const reasonMissing = !!state?.withReason && !reason.trim();

  return (
    <AlertDialog open={!!state} onOpenChange={(open) => { if (!open) close(false); }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{state?.title || 'Are you sure?'}</AlertDialogTitle>
          {state?.description && (
            <AlertDialogDescription>{state.description}</AlertDialogDescription>
          )}
        </AlertDialogHeader>
        {state?.withReason && (
          <div className="space-y-1">
            <label htmlFor="confirm-reason" className="text-sm font-medium">{state.reasonLabel || 'Reason'}</label>
            <Textarea id="confirm-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} rows={2} autoFocus placeholder={state.reasonPlaceholder || ''} />
          </div>
        )}
        <AlertDialogFooter>
          {!state?.alertOnly && (
            <AlertDialogCancel onClick={() => close(false)}>
              {state?.cancelLabel || 'Cancel'}
            </AlertDialogCancel>
          )}
          <AlertDialogAction
            disabled={reasonMissing}
            onClick={(e) => { if (reasonMissing) { e.preventDefault(); return; } close(true); }}
            className={state?.variant === 'destructive' ? 'bg-red-600 hover:bg-red-700 focus:ring-red-600' : ''}
          >
            {state?.confirmLabel || (state?.alertOnly ? 'OK' : 'Confirm')}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
