import { useRef, useState } from 'react';
import { Camera, Loader2, Trash2, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { supabase } from '@/integrations/supabase/client';
import { extractErrorMessage } from '@/lib/utils';

export function AvatarUploadCard({
  userId,
  fullName,
  avatarUrl,
  onUpdated,
}: {
  userId: string;
  fullName: string;
  avatarUrl?: string | null;
  onUpdated: () => Promise<void>;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState(false);

  const initials = fullName
    .split(' ')
    .slice(0, 2)
    .map((p) => p[0])
    .join('')
    .toUpperCase();

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
      toast.error('Please upload a PNG, JPG, or WebP photograph.');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      toast.error('Profile photograph must be 2 MB or smaller.');
      return;
    }

    setBusy(true);
    try {
      const ext = file.name.split('.').pop()?.toLowerCase() || 'jpg';
      const storagePath = `${userId}/avatar_${Date.now()}.${ext}`;
      const { error: upErr } = await supabase.storage
        .from('profile-avatars')
        .upload(storagePath, file, { contentType: file.type, upsert: true });
      if (upErr) throw upErr;

      const { error: profErr } = await supabase
        .from('profiles')
        .update({ avatar_url: storagePath })
        .eq('id', userId);
      if (profErr) throw profErr;

      await onUpdated();
      toast.success('Profile photograph updated across all role dashboards.');
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async () => {
    setBusy(true);
    try {
      const { error } = await supabase
        .from('profiles')
        .update({ avatar_url: null })
        .eq('id', userId);
      if (error) throw error;
      await onUpdated();
      toast.success('Profile photograph removed.');
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-4">
      <div className="relative h-16 w-16 rounded-full overflow-hidden border-2 border-[#E9B949] bg-primary-container text-white flex items-center justify-center font-bold text-lg shrink-0">
        {avatarUrl ? (
          <img src={avatarUrl} alt={fullName} className="h-full w-full object-cover" />
        ) : (
          <span>{initials}</span>
        )}
        {busy && (
          <div className="absolute inset-0 bg-black/50 flex items-center justify-center">
            <Loader2 className="h-5 w-5 animate-spin text-white" />
          </div>
        )}
      </div>

      <div className="space-y-2">
        <input
          ref={inputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          className="hidden"
          onChange={(e) => {
            void handleFile(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => inputRef.current?.click()}
          >
            {avatarUrl ? <Camera className="h-3.5 w-3.5" /> : <Upload className="h-3.5 w-3.5" />}
            {avatarUrl ? 'Replace Photo' : 'Upload Photo'}
          </Button>
          {avatarUrl && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => void handleRemove()}
              className="text-status-rejected"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Remove
            </Button>
          )}
        </div>
        <p className="text-[11px] text-text-muted">PNG, JPG, or WebP up to 2 MB</p>
      </div>
    </div>
  );
}
