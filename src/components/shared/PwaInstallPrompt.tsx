import { useEffect, useState } from 'react';
import { CheckCircle2, Download, Share, Smartphone, X } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

function isIosDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iphone|ipad|ipod/i.test(navigator.userAgent);
}

function isStandaloneMode(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true
  );
}

export function usePwaInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(isStandaloneMode);
  const [ios] = useState(isIosDevice);

  useEffect(() => {
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const onAppInstalled = () => {
      setInstalled(true);
      setDeferredPrompt(null);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onAppInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onAppInstalled);
    };
  }, []);

  const triggerInstall = async () => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const choice = await deferredPrompt.userChoice;
    if (choice.outcome === 'accepted') {
      setInstalled(true);
      setDeferredPrompt(null);
      return true;
    }
    return false;
  };

  return {
    canNativeInstall: Boolean(deferredPrompt),
    installed,
    ios,
    triggerInstall,
  };
}

export function IosInstallInstructions() {
  return (
    <div className="rounded-xl border border-[#E7B4FF] bg-[#F3E8FA]/60 p-4 space-y-2 text-xs text-text-primary">
      <div className="flex items-center gap-2 font-extrabold text-[#681B91]">
        <Share className="h-4 w-4" />
        <span>Install PassProof on iPhone / iPad (Safari)</span>
      </div>
      <ol className="list-decimal pl-5 space-y-1 text-text-muted">
        <li>Open the PassProof website in <strong>Safari</strong>.</li>
        <li>Tap the <strong>Share</strong> icon in the Safari toolbar.</li>
        <li>Select <strong>Add to Home Screen</strong>.</li>
        <li>Enable <strong>Open as Web App</strong> if the option is available.</li>
        <li>Tap <strong>Add</strong> in the top-right corner.</li>
        <li>Open <strong>PassProof</strong> directly from your Home Screen.</li>
      </ol>
    </div>
  );
}

export function InstallAppSection() {
  const { canNativeInstall, installed, ios, triggerInstall } = usePwaInstall();

  return (
    <div className="rounded-xl border border-border-subtle bg-surface-white p-5 shadow-rec-card space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <img
            src="/icons/icon-192.png"
            alt="REC PassProof Icon"
            className="h-12 w-12 rounded-xl border border-border-subtle object-contain"
          />
          <div>
            <h3 className="text-base font-extrabold text-primary">Install PassProof App (PWA)</h3>
            <p className="text-xs text-text-muted">
              Rajalakshmi Engineering College • Fast home-screen access &amp; offline pass viewing
            </p>
          </div>
        </div>
        {installed && (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-[#E8F5E9] border border-[#C8E6C9] px-3 py-1 text-xs font-bold text-[#1E7E34]">
            <CheckCircle2 className="h-4 w-4" />
            Installed
          </span>
        )}
      </div>

      {installed ? (
        <p className="text-xs text-text-muted">
          PassProof is currently running as an installed Progressive Web Application.
        </p>
      ) : ios ? (
        <IosInstallInstructions />
      ) : canNativeInstall ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-surface-container-low p-4">
          <p className="text-xs text-text-muted">
            Install PassProof on your device for instant launch, full-screen experience, and quick QR verification.
          </p>
          <Button type="button" onClick={() => void triggerInstall()}>
            <Download className="h-4 w-4" />
            Install PassProof App
          </Button>
        </div>
      ) : (
        <div className="rounded-xl bg-surface-container-low p-4 text-xs text-text-muted space-y-1.5">
          <p className="font-bold text-text-primary flex items-center gap-1.5">
            <Smartphone className="h-4 w-4 text-primary-container" />
            Browser Installation Guide
          </p>
          <p>
            In Chrome, Edge, or Brave, click the <strong>Install icon</strong> in the address bar or open browser menu → <strong>Install PassProof</strong> / <strong>Add to Home screen</strong>.
          </p>
        </div>
      )}
    </div>
  );
}

const DISMISS_KEY = 'passproof_pwa_invite_dismissed';

export function AutoPwaInstallBanner() {
  const { canNativeInstall, installed, ios, triggerInstall } = usePwaInstall();
  const [dismissed, setDismissed] = useState(() =>
    typeof window !== 'undefined' ? sessionStorage.getItem(DISMISS_KEY) === '1' : false,
  );
  const [showIosGuide, setShowIosGuide] = useState(false);

  if (installed || dismissed || (!canNativeInstall && !ios)) {
    return null;
  }

  const handleDismiss = () => {
    if (typeof window !== 'undefined') {
      sessionStorage.setItem(DISMISS_KEY, '1');
    }
    setDismissed(true);
  };

  return (
    <div className="rounded-xl border border-[#E7B4FF] bg-surface-white p-4 shadow-rec-card space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <img
            src="/icons/icon-192.png"
            alt="PassProof"
            className="h-11 w-11 rounded-xl border border-border-subtle shrink-0"
          />
          <div>
            <h3 className="text-sm font-extrabold text-primary">Install PassProof</h3>
            <p className="text-[11px] font-semibold text-text-muted">
              Rajalakshmi Engineering College • Instant OD Passes &amp; Notifications
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={handleDismiss}
          aria-label="Dismiss install prompt"
          className="h-8 w-8 rounded-full flex items-center justify-center text-text-muted hover:bg-surface-container"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {showIosGuide && ios && <IosInstallInstructions />}

      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          onClick={() => {
            if (ios) {
              setShowIosGuide(true);
            } else {
              void triggerInstall();
            }
          }}
        >
          <Download className="h-4 w-4" />
          Install App
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={handleDismiss}>
          Maybe Later
        </Button>
      </div>
    </div>
  );
}
