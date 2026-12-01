import { useEffect, useState } from 'react';
import { Download, RefreshCw, Share, Smartphone, WifiOff, X } from 'lucide-react';
import { useRegisterSW } from 'virtual:pwa-register/react';
import { Button } from '@/components/ui/button';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const DISMISS_KEY = 'passproof_pwa_prompt_dismissed_v1';

export function PwaBanners({ isOnline }: { isOnline: boolean }) {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [dismissed, setDismissed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(DISMISS_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [isInstalled, setIsInstalled] = useState(false);

  const {
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisterError(err) {
      console.warn('SW registration error:', err);
    },
  });

  useEffect(() => {
    const standalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as { standalone?: boolean }).standalone === true;
    setIsInstalled(standalone);

    const handler = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  const handleInstall = async () => {
    if (!deferredPrompt) return;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setDeferredPrompt(null);
      setIsInstalled(true);
    }
  };

  const handleDismiss = () => {
    setDismissed(true);
    try {
      localStorage.setItem(DISMISS_KEY, '1');
    } catch {
      // ignore
    }
  };

  return (
    <div className="space-y-2 px-4 lg:px-6 pt-2 empty:hidden">
      {!isOnline && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-xl border border-[#FFE082] bg-[#FFF8E1] px-4 py-2.5 text-xs text-[#B78103]"
        >
          <div className="flex items-center gap-2 font-semibold">
            <WifiOff className="h-4 w-4 shrink-0" />
            <span>
              You are offline. OD approvals, rejections, revocations, and live QR verification
              require an active internet connection.
            </span>
          </div>
        </div>
      )}

      {needRefresh && (
        <div className="flex items-center justify-between gap-3 rounded-xl border border-primary-container/30 bg-rec-lavender px-4 py-2.5 text-xs text-primary">
          <span className="font-semibold">
            A new version of PassProof is available. Refresh when ready (unsaved forms stay intact
            until you refresh).
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <Button size="sm" onClick={() => updateServiceWorker(true)}>
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh to Update
            </Button>
            <button
              type="button"
              onClick={() => setNeedRefresh(false)}
              aria-label="Dismiss update"
              className="p-1.5 text-primary"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}

      {deferredPrompt && !dismissed && !isInstalled && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-primary-container/30 bg-surface-white px-4 py-3 shadow-rec-card">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary-container text-white shrink-0">
              <Download className="h-5 w-5" />
            </div>
            <div>
              <p className="text-sm font-bold text-primary">Install PassProof App</p>
              <p className="text-xs text-text-muted">
                Quick gate pass access, QR scanning, and institutional notifications.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" onClick={handleInstall}>
              Install App
            </Button>
            <Button size="sm" variant="outline" onClick={handleDismiss}>
              Continue in Browser
            </Button>
            <button
              type="button"
              onClick={handleDismiss}
              aria-label="Dismiss install prompt"
              className="p-2 text-text-muted hover:text-text-primary"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function IosInstallInstructionsCard() {
  return (
    <div className="rounded-xl border border-border-subtle bg-surface-white p-4 shadow-rec-card space-y-2.5">
      <div className="flex items-center gap-2 text-primary font-bold text-sm">
        <Smartphone className="h-4 w-4 text-primary-container" />
        <span>Install PassProof on iPhone / iPad (iOS)</span>
      </div>
      <ol className="list-decimal list-inside space-y-1 text-xs text-on-surface-variant">
        <li>Open PassProof in Safari on your iPhone or iPad.</li>
        <li className="inline-flex items-center gap-1">
          <span>Tap the Share button</span>
          <Share className="h-3.5 w-3.5 inline text-primary-container" />
          <span>in the browser toolbar.</span>
        </li>
        <li>Select &ldquo;Add to Home Screen&rdquo; from the share sheet.</li>
        <li>Tap &ldquo;Add&rdquo; to launch PassProof as a standalone app.</li>
      </ol>
      <p className="text-[11px] text-text-muted">
        Note: Background Web Push on iOS requires installing to the Home Screen on a supported iOS
        version (16.4+).
      </p>
    </div>
  );
}
