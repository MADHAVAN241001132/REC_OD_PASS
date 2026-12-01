import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Html5Qrcode } from 'html5-qrcode';
import { Camera, QrCode, Search, ShieldAlert, ShieldCheck, StopCircle } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { PASS_VALIDITY_META } from '@/lib/constants';
import {
  verifyPassByCodeManual,
  verifyPassByTokenPublic,
} from '@/services/passproofService';
import { extractErrorMessage, formatDateReadable, formatTime12h } from '@/lib/utils';
import type { PublicPassVerificationResult } from '@/types/domain';

export function QrScannerCard() {
  const [searchParams] = useSearchParams();
  const [manualId, setManualId] = useState(searchParams.get('passId') || '');
  const [scanning, setScanning] = useState(false);
  const [result, setResult] = useState<PublicPassVerificationResult | null>(null);
  const [busy, setBusy] = useState(false);
  const scannerRef = useRef<Html5Qrcode | null>(null);

  useEffect(() => {
    return () => {
      if (scannerRef.current?.isScanning) {
        void scannerRef.current.stop().catch(() => {});
      }
    };
  }, []);

  const handleTokenDecoded = async (rawText: string) => {
    if (!navigator.onLine) {
      toast.error('Live internet connection required for pass verification.');
      return;
    }
    setBusy(true);
    try {
      const match = rawText.match(/\/verify\/([A-Za-z0-9_-]+)/);
      const token = match?.[1] ?? rawText.trim();
      const res = await verifyPassByTokenPublic(token);
      setResult(res);
      if (scannerRef.current?.isScanning) {
        await scannerRef.current.stop();
        setScanning(false);
      }
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const startScanner = async () => {
    try {
      const scanner = new Html5Qrcode('passproof-qr-reader');
      scannerRef.current = scanner;
      setScanning(true);
      await scanner.start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: { width: 220, height: 220 } },
        (decodedText) => {
          void handleTokenDecoded(decodedText);
        },
        () => {},
      );
    } catch (err) {
      setScanning(false);
      toast.error(
        `Camera unavailable (${extractErrorMessage(err)}). Use Manual Pass ID verification below.`,
      );
    }
  };

  const stopScanner = async () => {
    if (scannerRef.current?.isScanning) {
      await scannerRef.current.stop().catch(() => {});
    }
    setScanning(false);
  };

  const handleManualVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!navigator.onLine) {
      toast.error('Live internet connection required for pass verification.');
      return;
    }
    setBusy(true);
    try {
      const res = await verifyPassByCodeManual(manualId);
      setResult(res);
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const meta = result ? PASS_VALIDITY_META[result.found ? result.validity : 'invalid'] : null;

  return (
    <div className="space-y-4">
      {/* Camera Scanner Viewport (Stitch Golden Corner Brackets) */}
      <div className="rounded-xl border border-border-subtle bg-surface-white p-4 shadow-rec-card space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-bold text-primary">
            <QrCode className="h-4 w-4" />
            <span>Optical QR Pass Scanner</span>
          </div>
          {!scanning ? (
            <Button size="sm" variant="accent" onClick={() => void startScanner()}>
              <Camera className="h-4 w-4" />
              Start Camera
            </Button>
          ) : (
            <Button size="sm" variant="destructive" onClick={() => void stopScanner()}>
              <StopCircle className="h-4 w-4" />
              Stop Camera
            </Button>
          )}
        </div>

        <div className="relative rounded-xl bg-[#1b1c1c] min-h-[220px] flex items-center justify-center overflow-hidden">
          <div id="passproof-qr-reader" className="w-full" />
          {!scanning && (
            <p className="text-xs text-white/75 px-4 text-center">
              Click &ldquo;Start Camera&rdquo; to scan a student&apos;s PassProof QR code.
            </p>
          )}
        </div>
      </div>

      {/* Manual Pass ID Entry */}
      <form
        onSubmit={handleManualVerify}
        className="rounded-xl border border-border-subtle bg-surface-white p-4 shadow-rec-card space-y-3"
      >
        <h3 className="text-sm font-bold text-primary">Manual Pass ID Verification</h3>
        <div className="flex gap-2">
          <Input
            placeholder="e.g. OD-2026-IT-0001"
            value={manualId}
            onChange={(e) => setManualId(e.target.value)}
            required
          />
          <Button type="submit" disabled={busy}>
            <Search className="h-4 w-4" />
            Verify
          </Button>
        </div>
      </form>

      {/* Live Verification Result Card */}
      {result && meta && (
        <div className="rounded-xl border border-border-subtle bg-surface-white overflow-hidden shadow-rec-elevated">
          <div className={`px-4 py-3 flex items-center justify-between ${meta.bannerClass}`}>
            <span className="font-inter text-xs font-bold uppercase tracking-wider flex items-center gap-1.5">
              {result.validity === 'active_today_in_window' ? (
                <ShieldCheck className="h-4 w-4" />
              ) : (
                <ShieldAlert className="h-4 w-4" />
              )}
              {meta.label}
            </span>
            {result.pass_id && <Badge variant="gold">{result.pass_id}</Badge>}
          </div>
          {result.found ? (
            <div className="p-4 grid grid-cols-2 gap-2 text-xs">
              <div>
                <span className="text-text-muted block">Student</span>
                <span className="font-bold">{result.student_name}</span>
              </div>
              <div>
                <span className="text-text-muted block">Roll No</span>
                <span className="font-inter font-bold">{result.roll_no}</span>
              </div>
              <div className="col-span-2">
                <span className="text-text-muted block">Activity</span>
                <span className="font-semibold text-primary-container">
                  {result.event_or_activity_name}
                </span>
              </div>
              <div>
                <span className="text-text-muted block">Dates</span>
                <span>
                  {formatDateReadable(result.start_date)} – {formatDateReadable(result.end_date)}
                </span>
              </div>
              <div>
                <span className="text-text-muted block">Timing</span>
                <span>
                  {formatTime12h(result.start_time)} – {formatTime12h(result.end_time)}
                </span>
              </div>
            </div>
          ) : (
            <p className="p-4 text-xs text-status-rejected font-semibold">
              Pass not found or invalid verification token.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
