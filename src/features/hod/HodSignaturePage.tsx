import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { CheckCircle2, Eraser, PenTool, RotateCcw, Upload } from 'lucide-react';
import { AppShell } from '@/layouts/AppShell';
import { PageHeaderBanner } from '@/components/shared/PageHeaderBanner';
import { useAuth } from '@/contexts/AuthContext';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { FileUploadCard } from '@/components/shared/FileUploadCard';
import { CardSkeleton } from '@/components/shared/cards';
import { MAX_SIGNATURE_SIZE_BYTES } from '@/lib/constants';
import { fetchActiveHodSignature } from '@/services/passproofService';
import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';
import { processTransparentSignature } from '@/utils/signatureImage';
import { extractErrorMessage, formatDateTimeIST } from '@/lib/utils';

export function HodSignaturePage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const strokesRef = useRef<ImageData[]>([]);
  const isDrawingRef = useRef(false);

  const [mode, setMode] = useState<'draw' | 'upload'>('draw');
  const [designation, setDesignation] = useState('Head of Department');
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [hasDrawn, setHasDrawn] = useState(false);
  const [saving, setSaving] = useState(false);

  const activeSigQuery = useQuery({
    queryKey: ['hod-active-signature', user?.id],
    enabled: Boolean(user?.id && isSupabaseConfigured),
    queryFn: () => fetchActiveHodSignature(user!.id),
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = '#1B1124';
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
  }, [mode]);

  const getCoords = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    strokesRef.current.push(ctx.getImageData(0, 0, canvas.width, canvas.height));
    const { x, y } = getCoords(e);
    ctx.beginPath();
    ctx.moveTo(x, y);
    isDrawingRef.current = true;
    setHasDrawn(true);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current) return;
    const ctx = canvasRef.current?.getContext('2d');
    if (!ctx) return;
    const { x, y } = getCoords(e);
    ctx.lineTo(x, y);
    ctx.stroke();
  };

  const handlePointerUp = () => {
    isDrawingRef.current = false;
  };

  const handleClear = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    strokesRef.current = [];
    setHasDrawn(false);
  };

  const handleUndo = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    const prev = strokesRef.current.pop();
    if (!canvas || !ctx || !prev) return;
    ctx.putImageData(prev, 0, 0);
    if (strokesRef.current.length === 0) setHasDrawn(false);
  };

  const saveBlobSignature = async (blob: Blob, method: 'drawn' | 'uploaded') => {
    if (!user) return;
    setSaving(true);
    try {
      const processed = await processTransparentSignature(blob);
      const finalBlob = processed?.blob ?? blob;
      const ext = processed ? 'png' : method === 'uploaded' && uploadFile?.type === 'image/jpeg' ? 'jpg' : 'png';
      const storagePath = `${user.id}/sig_${Date.now()}_${crypto.randomUUID()}.${ext}`;

      const { error: upErr } = await supabase.storage
        .from('hod-signatures')
        .upload(storagePath, finalBlob, {
          contentType: finalBlob.type || 'image/png',
          upsert: false,
        });
      if (upErr) throw upErr;

      const { error: rpcErr } = await supabase.rpc('save_hod_signature', {
        p_storage_path: storagePath,
        p_signature_method: method,
        p_designation: designation.trim() || 'Head of Department',
        p_department_id: user.roles.find((r) => r.role === 'hod')?.department_id ?? null,
      });
      if (rpcErr) throw rpcErr;

      toast.success('HOD Digital Signature saved and activated.');
      setUploadFile(null);
      await queryClient.invalidateQueries({ queryKey: ['hod-active-signature'] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleSaveDrawn = async () => {
    const canvas = canvasRef.current;
    if (!canvas || !hasDrawn) {
      toast.error('Please draw your signature on the pad first.');
      return;
    }
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/png'),
    );
    if (!blob) {
      toast.error('Unable to export signature image.');
      return;
    }
    await saveBlobSignature(blob, 'drawn');
  };

  const handleSaveUploaded = async () => {
    if (!uploadFile) {
      toast.error('Select a PNG or JPG signature image first.');
      return;
    }
    await saveBlobSignature(uploadFile, 'uploaded');
  };

  return (
    <AppShell
      title="HOD Digital Signature"
      hideAutoHeader
      breadcrumbs={[{ label: 'HOD', to: '/hod/dashboard' }, { label: 'Digital Signature' }]}
    >
      <div className="max-w-3xl mx-auto space-y-6">
        <PageHeaderBanner
          title="HOD Digital Signature Management"
          description="Draw or upload your official transparent signature for embedding on approved digital OD passes and PDFs."
          roleLabel="HOD Authority"
          icon={PenTool}
        />
        {/* Current Active Signature Card */}
        <section className="rounded-xl border border-border-subtle bg-surface-white p-5 shadow-rec-card space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-bold text-primary">Active Digital Signature</h2>
            {activeSigQuery.data && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#E8F5E9] border border-[#C8E6C9] px-2.5 py-0.5 text-xs font-bold text-[#1E7E34]">
                <CheckCircle2 className="h-3.5 w-3.5" />
                Version {activeSigQuery.data.version_number} ({activeSigQuery.data.signature_method})
              </span>
            )}
          </div>

          {activeSigQuery.isLoading ? (
            <CardSkeleton count={1} />
          ) : activeSigQuery.data ? (
            <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl bg-surface-container-low p-4">
              <div className="space-y-1 text-xs">
                <p className="font-bold text-text-primary">{user?.full_name}</p>
                <p className="text-text-muted">{activeSigQuery.data.designation}</p>
                <p className="text-[11px] text-text-muted">
                  Activated: {formatDateTimeIST(activeSigQuery.data.created_at)}
                </p>
              </div>
              {activeSigQuery.data.signed_url && (
                <img
                  src={activeSigQuery.data.signed_url}
                  alt="Active HOD Digital Signature"
                  className="h-20 w-auto max-w-[240px] object-contain bg-white rounded-lg border border-border-subtle p-2"
                />
              )}
            </div>
          ) : (
            <div className="rounded-xl bg-[#FFF8E1] border border-[#FFE082] p-4 text-xs text-[#795900]">
              No active HOD digital signature configured yet. Draw or upload your signature below to enable final OD pass signing.
            </div>
          )}
        </section>

        {/* Signature Capture / Upload Card */}
        <section className="rounded-xl border border-border-subtle bg-surface-white p-5 shadow-rec-card space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex gap-2">
              <Button
                type="button"
                variant={mode === 'draw' ? 'default' : 'outline'}
                onClick={() => setMode('draw')}
              >
                <PenTool className="h-4 w-4" />
                Draw Signature
              </Button>
              <Button
                type="button"
                variant={mode === 'upload' ? 'default' : 'outline'}
                onClick={() => setMode('upload')}
              >
                <Upload className="h-4 w-4" />
                Upload PNG / JPG
              </Button>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="hod-designation">Official Designation</Label>
            <Input
              id="hod-designation"
              value={designation}
              onChange={(e) => setDesignation(e.target.value)}
              placeholder="e.g. Professor & Head of Department - CSE"
            />
          </div>

          {mode === 'draw' ? (
            <div className="space-y-3">
              <div className="rounded-xl border-2 border-dashed border-[#681B91]/40 bg-white overflow-hidden">
                <canvas
                  ref={canvasRef}
                  width={600}
                  height={180}
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerUp}
                  onPointerLeave={handlePointerUp}
                  className="w-full h-44 touch-none cursor-crosshair block"
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex gap-2">
                  <Button type="button" variant="outline" size="sm" onClick={handleUndo}>
                    <RotateCcw className="h-4 w-4" />
                    Undo
                  </Button>
                  <Button type="button" variant="outline" size="sm" onClick={handleClear}>
                    <Eraser className="h-4 w-4" />
                    Clear
                  </Button>
                </div>
                <Button type="button" onClick={handleSaveDrawn} disabled={saving || !hasDrawn}>
                  {saving ? 'Saving...' : 'Save Drawn Signature'}
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <FileUploadCard
                label="Upload Signature Image (PNG / JPG)"
                accept="image/png,image/jpeg,.png,.jpg,.jpeg"
                maxSizeBytes={MAX_SIGNATURE_SIZE_BYTES}
                file={uploadFile}
                onFileSelect={setUploadFile}
                helperText="Transparent PNG recommended • Max 2 MB"
              />
              <div className="flex justify-end">
                <Button type="button" onClick={handleSaveUploaded} disabled={saving || !uploadFile}>
                  {saving ? 'Uploading...' : 'Save Uploaded Signature'}
                </Button>
              </div>
            </div>
          )}
        </section>
      </div>
    </AppShell>
  );
}
