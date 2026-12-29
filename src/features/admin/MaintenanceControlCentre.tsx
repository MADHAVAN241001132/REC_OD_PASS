import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  UserMinus,
  Users,
  Wrench,
} from 'lucide-react';
import { toast } from 'sonner';
import { supabase } from '@/integrations/supabase/client';
import { extractErrorMessage, formatDateTimeIST } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { CardSkeleton } from '@/components/shared/cards';
import { RECLogo } from '@/components/shared/RECLogo';
import { ZentroBranding } from '@/components/shared/ZentroBranding';
import { setGlobalLoader } from '@/components/shared/RecLoader';

interface MaintenanceStatusPayload {
  is_enabled: boolean;
  active: boolean;
  allowed: boolean;
  is_admin: boolean;
  mode: 'immediate' | 'scheduled' | 'emergency';
  title: string;
  message: string;
  start_at: string | null;
  end_at: string | null;
  auto_deactivate: boolean;
  allowlist_count: number;
}

interface AllowlistRow {
  id: string;
  user_id: string;
  expires_at: string | null;
  notes: string | null;
  created_at: string;
  profiles?: { full_name?: string; email?: string } | null;
}

interface DirectoryUser {
  id: string;
  full_name: string;
  email: string | null;
  identifier: string;
  roles: string[];
  section?: string | null;
}

function toLocalDatetimeInput(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  // Format explicitly in Asia/Kolkata (+05:30)
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(d);
  const get = (t: string) => parts.find((p) => p.type === t)?.value || '00';
  const hh = get('hour') === '24' ? '00' : get('hour');
  return `${get('year')}-${get('month')}-${get('day')}T${hh}:${get('minute')}`;
}

function fromISTDatetimeInput(localStr: string): string | null {
  if (!localStr.trim()) return null;
  // Interpret YYYY-MM-DDTHH:mm as Asia/Kolkata (+05:30)
  const d = new Date(`${localStr}:00+05:30`);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

export function MaintenanceControlPanel() {
  const queryClient = useQueryClient();

  const statusQuery = useQuery({
    queryKey: ['maintenance-status-admin'],
    queryFn: async () => {
      const { data, error } = await supabase.rpc('get_maintenance_status');
      if (error) throw error;
      return data as MaintenanceStatusPayload;
    },
  });

  const allowlistQuery = useQuery({
    queryKey: ['maintenance-allowlist'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('maintenance_allowlist')
        .select('*, profiles:user_id(full_name, email)')
        .order('created_at', { ascending: false });
      if (error) throw error;
      return (data ?? []) as AllowlistRow[];
    },
  });

  const usersQuery = useQuery({
    queryKey: ['maintenance-user-directory'],
    queryFn: async () => {
      const [profs, stus, facs, roles] = await Promise.all([
        supabase.from('profiles').select('id, full_name, email').eq('is_active', true),
        supabase.from('students').select('user_id, register_no, roll_no, section').eq('is_active', true),
        supabase.from('faculty').select('user_id, staff_id').eq('is_active', true),
        supabase.from('user_roles').select('user_id, role').eq('is_active', true),
      ]);
      const stuByUid = new Map((stus.data ?? []).map((s) => [s.user_id, s]));
      const facByUid = new Map((facs.data ?? []).map((f) => [f.user_id, f]));
      const rolesByUid = new Map<string, string[]>();
      for (const r of roles.data ?? []) {
        const list = rolesByUid.get(r.user_id) ?? [];
        list.push(r.role);
        rolesByUid.set(r.user_id, list);
      }
      return (profs.data ?? [])
        .map((p) => {
          const s = stuByUid.get(p.id);
          const f = facByUid.get(p.id);
          const rList = rolesByUid.get(p.id) ?? [];
          return {
            id: p.id,
            full_name: p.full_name,
            email: p.email,
            identifier: s?.register_no || s?.roll_no || f?.staff_id || p.email || '',
            roles: rList,
            section: s?.section ?? null,
          } satisfies DirectoryUser;
        })
        .filter((u) => !u.roles.includes('admin'));
    },
  });

  const [mode, setMode] = useState<'immediate' | 'scheduled' | 'emergency'>('immediate');
  const [title, setTitle] = useState('Scheduled System Maintenance');
  const [message, setMessage] = useState(
    'REC PassProof is temporarily undergoing scheduled maintenance. Please return at the scheduled restoration time.',
  );
  const [startAt, setStartAt] = useState('');
  const [endAt, setEndAt] = useState('');
  const [autoDeactivate, setAutoDeactivate] = useState(true);
  const [saving, setSaving] = useState(false);

  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [sectionFilter, setSectionFilter] = useState('all');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [expiryAt, setExpiryAt] = useState('');
  const [grantBusy, setGrantBusy] = useState(false);

  useEffect(() => {
    const d = statusQuery.data;
    if (!d) return;
    setMode(d.mode);
    setTitle(d.title);
    setMessage(d.message);
    setStartAt(toLocalDatetimeInput(d.start_at));
    setEndAt(toLocalDatetimeInput(d.end_at));
    setAutoDeactivate(d.auto_deactivate);
  }, [statusQuery.data]);

  const allowlistedIds = useMemo(
    () => new Set((allowlistQuery.data ?? []).map((a) => a.user_id)),
    [allowlistQuery.data],
  );

  const filteredDirectory = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (usersQuery.data ?? []).filter((u) => {
      if (roleFilter !== 'all' && !u.roles.includes(roleFilter)) return false;
      if (sectionFilter !== 'all' && u.section !== sectionFilter) return false;
      if (!q) return true;
      return (
        u.full_name.toLowerCase().includes(q) ||
        u.identifier.toLowerCase().includes(q) ||
        (u.email || '').toLowerCase().includes(q)
      );
    });
  }, [usersQuery.data, search, roleFilter, sectionFilter]);

  async function saveMaintenance(nextEnabled: boolean, overrideMode?: 'immediate' | 'scheduled' | 'emergency') {
    setSaving(true);
    setGlobalLoader(
      true,
      nextEnabled ? 'Activating maintenance mode...' : 'Restoring system access...',
      'Updating Asia/Kolkata schedule and system policies',
    );
    try {
      const m = overrideMode ?? mode;
      const startIso = fromISTDatetimeInput(startAt);
      const endIso = fromISTDatetimeInput(endAt);
      const { error } = await supabase.rpc('admin_set_maintenance_config', {
        p_is_enabled: nextEnabled,
        p_mode: m,
        p_title: title,
        p_message: message,
        p_start_at: startIso,
        p_end_at: endIso,
        p_auto_deactivate: autoDeactivate,
      });
      if (error) throw error;
      toast.success(nextEnabled ? 'Maintenance mode updated & activated.' : 'Maintenance mode disabled. System operational.');
      await queryClient.invalidateQueries({ queryKey: ['maintenance-status-admin'] });
      await queryClient.invalidateQueries({ queryKey: ['maintenance-status'] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setGlobalLoader(false);
      setSaving(false);
    }
  }

  async function handleGrantBulk() {
    if (selectedIds.length === 0) return;
    setGrantBusy(true);
    try {
      const expiresIso = fromISTDatetimeInput(expiryAt);
      const rows = selectedIds.map((uid) => ({
        user_id: uid,
        expires_at: expiresIso,
        notes: 'Granted via Maintenance Control Centre',
      }));
      const { error } = await supabase
        .from('maintenance_allowlist')
        .upsert(rows, { onConflict: 'user_id' });
      if (error) throw error;
      await supabase.from('audit_logs').insert({
        actor_role: 'admin',
        action: 'maintenance_allowlist_granted',
        entity_type: 'maintenance_allowlist',
        after_state: { count: selectedIds.length, expires_at: expiresIso },
        human_message: `Granted maintenance access to ${selectedIds.length} user(s).`,
      });
      toast.success(`Granted maintenance access to ${selectedIds.length} user(s).`);
      setSelectedIds([]);
      await queryClient.invalidateQueries({ queryKey: ['maintenance-allowlist'] });
      await queryClient.invalidateQueries({ queryKey: ['maintenance-status-admin'] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setGrantBusy(false);
    }
  }

  async function handleRevokeAccess(userId: string) {
    try {
      const { error } = await supabase.from('maintenance_allowlist').delete().eq('user_id', userId);
      if (error) throw error;
      await supabase.from('audit_logs').insert({
        actor_role: 'admin',
        action: 'maintenance_allowlist_revoked',
        entity_type: 'maintenance_allowlist',
        entity_id: userId,
        human_message: 'Revoked maintenance allowlist access.',
      });
      toast.success('Maintenance access revoked.');
      await queryClient.invalidateQueries({ queryKey: ['maintenance-allowlist'] });
      await queryClient.invalidateQueries({ queryKey: ['maintenance-status-admin'] });
    } catch (err) {
      toast.error(extractErrorMessage(err));
    }
  }

  const st = statusQuery.data;

  return (
    <div className="space-y-5">
      {/* Status Overview */}
      <div className="rounded-2xl border border-border-subtle bg-surface-white p-5 shadow-rec-card space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Wrench className="h-5 w-5 text-primary-container" />
            <div>
              <h3 className="text-base font-extrabold text-text-primary">
                Maintenance Control Centre (Asia/Kolkata)
              </h3>
              <p className="text-xs text-text-muted">
                Control system-wide maintenance mode, scheduled windows, and selective user access.
              </p>
            </div>
          </div>
          <Badge variant={st?.active ? 'rejected' : 'approved'}>
            {st?.active ? 'Under Maintenance' : 'Operational'}
          </Badge>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <div className="rounded-xl bg-surface-container-low p-3">
            <span className="text-[10px] uppercase font-bold text-text-muted block">System Status</span>
            <span className="font-extrabold text-sm text-text-primary">
              {st?.active ? 'Under Maintenance' : 'Operational'}
            </span>
          </div>
          <div className="rounded-xl bg-surface-container-low p-3">
            <span className="text-[10px] uppercase font-bold text-text-muted block">Start Time (IST)</span>
            <span className="font-semibold text-text-primary">
              {st?.start_at ? formatDateTimeIST(st.start_at) : 'Immediate'}
            </span>
          </div>
          <div className="rounded-xl bg-surface-container-low p-3">
            <span className="text-[10px] uppercase font-bold text-text-muted block">Expected Restoration</span>
            <span className="font-semibold text-text-primary">
              {st?.end_at ? formatDateTimeIST(st.end_at) : 'Until Disabled'}
            </span>
          </div>
          <div className="rounded-xl bg-surface-container-low p-3">
            <span className="text-[10px] uppercase font-bold text-text-muted block">Permitted Accounts</span>
            <span className="font-extrabold text-sm text-primary-container">
              {st?.allowlist_count ?? 0} (+ Admin)
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1">
            <Label>Activation Mode</Label>
            <select
              aria-label="Maintenance Mode"
              value={mode}
              onChange={(e) => setMode(e.target.value as 'immediate' | 'scheduled' | 'emergency')}
              className="h-11 w-full rounded-lg border border-border-subtle bg-surface-container-low px-3 text-sm"
            >
              <option value="immediate">Immediate Maintenance</option>
              <option value="scheduled">Scheduled Maintenance</option>
              <option value="emergency">Emergency Maintenance</option>
            </select>
          </div>
          <div className="space-y-1">
            <Label>Maintenance Title</Label>
            <Input value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div className="space-y-1 sm:col-span-2">
            <Label>Maintenance Message / Reason</Label>
            <textarea
              rows={2}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              className="w-full rounded-xl border border-border-subtle bg-surface-container-low p-3 text-sm"
            />
          </div>
          <div className="space-y-1 min-w-0">
            <Label>Start Date &amp; Time</Label>
            <Input type="datetime-local" value={startAt} onChange={(e) => setStartAt(e.target.value)} />
          </div>
          <div className="space-y-1 min-w-0">
            <Label>Expected Restoration Date &amp; Time</Label>
            <Input type="datetime-local" value={endAt} onChange={(e) => setEndAt(e.target.value)} />
          </div>
        </div>

        <label className="inline-flex items-center gap-2 text-xs font-semibold cursor-pointer">
          <input
            type="checkbox"
            checked={autoDeactivate}
            onChange={(e) => setAutoDeactivate(e.target.checked)}
          />
          Automatically restore normal access when Expected Restoration time is reached
        </label>

        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-border-subtle">
          <Button type="button" disabled={saving} onClick={() => void saveMaintenance(true)}>
            <ShieldAlert className="h-4 w-4" />
            {st?.is_enabled ? 'Update Active Maintenance' : 'Enable Maintenance Mode'}
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={saving}
            onClick={() => void saveMaintenance(true, 'emergency')}
          >
            <AlertTriangle className="h-4 w-4" />
            Emergency Maintenance Now
          </Button>
          {st?.is_enabled && (
            <Button
              type="button"
              variant="outline"
              disabled={saving}
              onClick={() => void saveMaintenance(false)}
            >
              <CheckCircle2 className="h-4 w-4 text-green-600" />
              Disable Maintenance Mode
            </Button>
          )}
        </div>
      </div>

      {/* Selective Maintenance Access */}
      <div className="rounded-2xl border border-border-subtle bg-surface-white p-5 shadow-rec-card space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-extrabold text-text-primary flex items-center gap-2">
              <Users className="h-4 w-4 text-primary-container" />
              Allowed Users During Maintenance
            </h3>
            <p className="text-xs text-text-muted">
              Admin always retains access. Select individual or multiple accounts to grant temporary access during maintenance.
            </p>
          </div>
          <Badge variant="lavender">{allowlistQuery.data?.length ?? 0} Permitted</Badge>
        </div>

        {/* Currently Permitted */}
        {(allowlistQuery.data ?? []).length > 0 && (
          <div className="space-y-2">
            <p className="text-[11px] font-bold uppercase text-primary-container">Currently Permitted Users</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {(allowlistQuery.data ?? []).map((a) => (
                <div
                  key={a.id}
                  className="rounded-xl border border-border-subtle bg-surface-container-low p-2.5 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0">
                    <div className="font-bold truncate">{a.profiles?.full_name || a.user_id}</div>
                    <div className="text-[11px] text-text-muted truncate">
                      {a.expires_at ? `Expires: ${formatDateTimeIST(a.expires_at)}` : 'No expiry'}
                    </div>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => void handleRevokeAccess(a.user_id)}
                  >
                    <UserMinus className="h-3.5 w-3.5 text-red-600" />
                    Revoke
                  </Button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Search & Grant */}
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
          <Input
            placeholder="Search name, Reg No, Staff ID..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="sm:col-span-2"
          />
          <select
            aria-label="Filter by role"
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value)}
            className="h-11 rounded-lg border border-border-subtle bg-surface-container-low px-2.5 text-xs font-semibold"
          >
            <option value="all">All Roles</option>
            <option value="student">Student</option>
            <option value="faculty">Faculty</option>
            <option value="class_incharge">Class Incharge</option>
            <option value="mentor">Mentor</option>
            <option value="ahod">AHOD</option>
            <option value="hod">HOD</option>
            <option value="event_head">Event Head</option>
          </select>
          <select
            aria-label="Filter by section"
            value={sectionFilter}
            onChange={(e) => setSectionFilter(e.target.value)}
            className="h-11 rounded-lg border border-border-subtle bg-surface-container-low px-2.5 text-xs font-semibold"
          >
            <option value="all">All Sections</option>
            {['A', 'B', 'C', 'D', 'E'].map((sec) => (
              <option key={sec} value={sec}>Section {sec}</option>
            ))}
          </select>
        </div>

        <div className="flex flex-wrap items-end justify-between gap-2">
          <div className="space-y-1 min-w-[220px]">
            <Label className="text-xs">Optional Access Expiry</Label>
            <Input type="datetime-local" value={expiryAt} onChange={(e) => setExpiryAt(e.target.value)} />
          </div>
          <Button
            type="button"
            size="sm"
            disabled={selectedIds.length === 0 || grantBusy}
            onClick={() => void handleGrantBulk()}
          >
            <UserCheck className="h-4 w-4" />
            Grant Temporary Access ({selectedIds.length})
          </Button>
        </div>

        {usersQuery.isLoading ? (
          <CardSkeleton count={2} />
        ) : (
          <div className="max-h-64 overflow-y-auto rounded-xl border border-border-subtle divide-y divide-border-subtle">
            {filteredDirectory.slice(0, 60).map((u) => {
              const checked = selectedIds.includes(u.id);
              const alreadyAllowed = allowlistedIds.has(u.id);
              return (
                <label
                  key={u.id}
                  className="flex items-center justify-between gap-3 px-3 py-2 text-xs hover:bg-surface-container-low cursor-pointer"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(e) =>
                        setSelectedIds((prev) =>
                          e.target.checked ? [...prev, u.id] : prev.filter((x) => x !== u.id),
                        )
                      }
                    />
                    <div className="min-w-0">
                      <div className="font-bold text-text-primary truncate">{u.full_name}</div>
                      <div className="text-[11px] text-text-muted font-mono truncate">
                        {u.identifier} • {u.roles.join(', ')}
                      </div>
                    </div>
                  </div>
                  {alreadyAllowed && (
                    <Badge variant="approved" className="shrink-0">Permitted</Badge>
                  )}
                </label>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

export function MaintenanceScreen({
  status,
  onRetry,
}: {
  status: MaintenanceStatusPayload;
  onRetry: () => void;
}) {
  const [countdown, setCountdown] = useState<string>('');

  useEffect(() => {
    if (!status.end_at) {
      setCountdown('');
      return;
    }
    const tick = () => {
      const diff = new Date(status.end_at!).getTime() - Date.now();
      if (diff <= 0) {
        setCountdown('Restoration window reached — checking status...');
        onRetry();
        return;
      }
      const h = Math.floor(diff / 3600000);
      const m = Math.floor((diff % 3600000) / 60000);
      const s = Math.floor((diff % 60000) / 1000);
      setCountdown(`${h}h ${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`);
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [status.end_at, onRetry]);

  return (
    <div className="min-h-dvh flex items-center justify-center bg-gradient-to-br from-[#FBF7FE] via-white to-[#F3E8FA] p-4">
      <div className="max-w-lg w-full rounded-3xl border border-[#E7B4FF] bg-white p-6 sm:p-8 shadow-xl text-center space-y-5">
        <div className="flex flex-col items-center gap-2">
          <RECLogo variant="pass" />
          <div className="text-xs font-extrabold uppercase tracking-wider text-primary-container">
            Rajalakshmi Engineering College • REC PassProof
          </div>
        </div>

        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#681B91] text-[#F9D67A]">
          <ShieldCheck className="h-7 w-7" />
        </div>

        <div className="space-y-2">
          <Badge variant="pending">Maintenance in Progress</Badge>
          <h1 className="text-xl sm:text-2xl font-extrabold text-text-primary">{status.title}</h1>
          <p className="text-sm text-text-muted leading-relaxed">{status.message}</p>
        </div>

        {status.end_at ? (
          <div className="rounded-2xl border border-border-subtle bg-surface-container-low p-4 space-y-1">
            <div className="text-[11px] font-bold uppercase text-text-muted flex items-center justify-center gap-1.5">
              <Clock className="h-3.5 w-3.5 text-primary-container" />
              Expected Restoration (IST)
            </div>
            <div className="text-sm font-bold text-text-primary">{formatDateTimeIST(status.end_at)}</div>
            {countdown && (
              <div className="text-lg font-extrabold font-mono text-primary-container pt-1">
                {countdown}
              </div>
            )}
          </div>
        ) : (
          <div className="rounded-2xl border border-border-subtle bg-surface-container-low p-3.5 text-xs text-text-muted">
            System restoration will be announced once maintenance completes.
          </div>
        )}

        <Button type="button" onClick={onRetry} className="w-full sm:w-auto">
          <RefreshCw className="h-4 w-4" />
          Check Status / Try Again
        </Button>

        <div className="pt-2 border-t border-border-subtle">
          <ZentroBranding variant="compact" />
        </div>
      </div>
    </div>
  );
}
