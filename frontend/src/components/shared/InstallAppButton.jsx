import { useEffect, useState, useSyncExternalStore } from 'react';
import { useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CheckCircle2, Download, Share, PlusSquare } from 'lucide-react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { canPromptInstall, currentInstallMode, promptInstall, setManifestFor, subscribeInstall } from '@/lib/installApp';

// Keeps the page pointed at the right app (staff or portal) as the user moves around.
export function AppManifest() {
  const { pathname } = useLocation();
  useEffect(() => { setManifestFor(pathname); }, [pathname]);
  return null;
}

const useInstallMode = () => useSyncExternalStore(subscribeInstall, currentInstallMode, () => 'none');

const STYLES = {
  // Staff top bar: a quiet text button like the language toggle.
  topbar: 'inline-flex items-center gap-1.5 h-8 px-2 rounded-md text-xs font-semibold text-muted-foreground hover:text-foreground hover:bg-accent',
  // Under a sign-in form (staff and portal).
  login: 'w-full inline-flex items-center justify-center gap-2 h-10 rounded-lg border border-border bg-background text-sm font-medium text-foreground hover:bg-accent',
  // Portal's dark sidebar.
  sidebar: 'flex items-center gap-2 w-full px-3 py-2.5 rounded-xl text-sm text-slate-400 hover:bg-white/5 hover:text-white transition-colors',
  // Portal's mobile top bar: icon only.
  icon: 'inline-flex items-center justify-center w-9 h-9 rounded-lg text-slate-500 hover:bg-slate-100',
};

// "Install OneBook" — shown where the browser can install (or on an iPhone, with
// the steps), hidden inside the installed app. In the browser on a device that
// already has the app it says so instead of installing a second copy.
export default function InstallAppButton({ variant = 'topbar', portal = false, className }) {
  const { t } = useTranslation();
  const mode = useInstallMode();
  const [help, setHelp] = useState(null); // null · 'ios' · 'already'
  if (mode === 'installed' || mode === 'none') return null;

  const label = portal
    ? t('install.buttonPortal', { defaultValue: 'Install the Portal app' })
    : t('install.button', { defaultValue: 'Install OneBook' });
  const short = t('install.short', { defaultValue: 'Install' });

  async function install() {
    setHelp(null);
    if (await promptInstall()) {
      toast.success(t('install.done', { defaultValue: 'Installed. Open it any time from its icon on your desktop, Start menu or home screen.' }));
    }
  }

  function onClick() {
    if (mode === 'ios' || mode === 'already') { setHelp(mode); return; }
    install();
  }

  return (
    <>
      <button type="button" onClick={onClick} className={cn(STYLES[variant], className)}
        title={t('install.hint', { defaultValue: 'Add an icon to open it like any other program, without the browser' })}
        aria-label={label}>
        <Download className="w-4 h-4 shrink-0" />
        {variant !== 'icon' && <span>{variant === 'topbar' ? short : label}</span>}
      </button>
      <Dialog open={help === 'already'} onOpenChange={(open) => { if (!open) setHelp(null); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
              {portal
                ? t('install.alreadyTitlePortal', { defaultValue: 'The Portal app is already installed' })
                : t('install.alreadyTitle', { defaultValue: 'OneBook is already installed' })}
            </DialogTitle>
            <DialogDescription>
              {t('install.alreadyBody', { defaultValue: 'It is already on this device, so there is no need to install it again. Open it from its icon on your desktop, Start menu or home screen.' })}
            </DialogDescription>
          </DialogHeader>
          {canPromptInstall() && (
            <p className="text-xs text-muted-foreground">
              {t('install.reinstallHint', { defaultValue: 'Removed it from this device?' })}{' '}
              <button type="button" onClick={install} className="font-semibold text-primary underline underline-offset-2">
                {t('install.reinstall', { defaultValue: 'Install it again' })}
              </button>
            </p>
          )}
        </DialogContent>
      </Dialog>
      <Dialog open={help === 'ios'} onOpenChange={(open) => { if (!open) setHelp(null); }}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{label}</DialogTitle>
            <DialogDescription>{t('install.iosIntro', { defaultValue: 'On iPhone or iPad, add it from Safari:' })}</DialogDescription>
          </DialogHeader>
          <ol className="space-y-3 text-sm">
            <li className="flex items-start gap-2"><span className="font-semibold">1.</span><span>{t('install.iosStep1', { defaultValue: 'Tap the Share button' })} <Share className="inline w-4 h-4 align-text-bottom" /> {t('install.iosStep1b', { defaultValue: 'at the bottom of the screen.' })}</span></li>
            <li className="flex items-start gap-2"><span className="font-semibold">2.</span><span>{t('install.iosStep2', { defaultValue: 'Choose' })} <PlusSquare className="inline w-4 h-4 align-text-bottom" /> <b>{t('install.iosAddHome', { defaultValue: 'Add to Home Screen' })}</b>.</span></li>
            <li className="flex items-start gap-2"><span className="font-semibold">3.</span><span>{t('install.iosStep3', { defaultValue: 'Tap Add. The OneBook icon appears on your home screen.' })}</span></li>
          </ol>
        </DialogContent>
      </Dialog>
    </>
  );
}
