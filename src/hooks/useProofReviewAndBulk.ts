import { useCallback, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { createSignedProofUrl } from '@/services/passproofService';
import { supabase, isSupabaseConfigured } from '@/integrations/supabase/client';
import { extractErrorMessage } from '@/lib/utils';
import type { OdApplication } from '@/types/domain';
import type { BulkResultSummary } from '@/components/shared/BulkApprovalBar';

export function useProofReviewAndBulk(userId: string | undefined, activeRole: string) {
  const queryClient = useQueryClient();
  const [viewedLocal, setViewedLocal] = useState<Record<string, boolean>>({});
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const [bulkBusy, setBulkBusy] = useState(false);

  const [viewerState, setViewerState] = useState<{
    open: boolean;
    fileName: string;
    mimeType?: string;
    url: string | null;
    odId?: string;
    attachmentId?: string;
  }>({ open: false, fileName: '', url: null });

  const proofLogsQuery = useQuery({
    queryKey: ['reviewer-proof-logs', userId],
    enabled: Boolean(userId && isSupabaseConfigured),
    queryFn: async () => {
      const { data, error } = await supabase
        .from('proof_view_logs')
        .select('od_record_id, attachment_id')
        .eq('viewer_id', userId!);
      if (error) throw error;
      return data ?? [];
    },
  });

  const isProofViewed = useCallback(
    (od: OdApplication): boolean => {
      const proof = od.attachments?.find(
        (a) =>
          a.is_current &&
          (a.attachment_kind === 'supporting_proof' || a.attachment_kind === 'event_document'),
      );
      if (!proof) return true; // No proof attachment present
      if (viewedLocal[od.id]) return true;
      return (proofLogsQuery.data ?? []).some(
        (l) => l.od_record_id === od.id && l.attachment_id === proof.id,
      );
    },
    [proofLogsQuery.data, viewedLocal],
  );

  const openProofViewer = async (od: OdApplication) => {
    const proof = od.attachments?.find(
      (a) =>
        a.is_current &&
        (a.attachment_kind === 'supporting_proof' || a.attachment_kind === 'event_document'),
    );
    if (!proof) {
      toast.error('No supporting proof document attached.');
      return;
    }

    try {
      setViewerState({
        open: true,
        fileName: proof.file_name,
        mimeType: proof.mime_type,
        url: null,
        odId: od.id,
        attachmentId: proof.id,
      });
      const url = await createSignedProofUrl(proof.bucket_id, proof.storage_path);
      setViewerState((prev) => ({ ...prev, url }));
    } catch (err) {
      setViewerState((prev) => ({ ...prev, open: false }));
      toast.error(extractErrorMessage(err, 'Unable to open supporting proof document.'));
    }
  };

  const handleViewerViewed = useCallback(async () => {
    const { odId, attachmentId } = viewerState;
    if (!odId || !attachmentId || viewedLocal[odId]) return;
    try {
      const { error } = await supabase.rpc('acknowledge_proof_view', {
        p_od_record_id: odId,
        p_attachment_id: attachmentId,
        p_viewer_role: activeRole,
      });
      if (!error) {
        setViewedLocal((prev) => ({ ...prev, [odId]: true }));
        void queryClient.invalidateQueries({ queryKey: ['reviewer-proof-logs'] });
      }
    } catch {
      // ignore duplicate log error
    }
  }, [activeRole, queryClient, viewedLocal, viewerState]);

  const toggleSelect = (id: string, checked: boolean) => {
    setSelectedIds((prev) => ({ ...prev, [id]: checked }));
  };

  const selectAllPage = (items: OdApplication[], checked: boolean) => {
    setSelectedIds((prev) => {
      const next = { ...prev };
      items.forEach((o) => {
        next[o.id] = checked;
      });
      return next;
    });
  };

  const selectAllFiltered = (items: OdApplication[]) => {
    const next: Record<string, boolean> = {};
    items.forEach((o) => {
      next[o.id] = true;
    });
    setSelectedIds(next);
  };

  const clearSelection = () => setSelectedIds({});

  const runIntelligentBulkApprove = async (
    candidateList: OdApplication[],
    options: { allowUnreviewedException: boolean; reason: string },
  ): Promise<BulkResultSummary | undefined> => {
    if (candidateList.length === 0) return undefined;
    setBulkBusy(true);
    try {
      const { data, error } = await supabase.rpc('bulk_decide_od_records_v2', {
        p_od_ids: candidateList.map((o) => o.id),
        p_role: activeRole,
        p_decision: 'approve',
        p_remarks: options.reason.trim(),
        p_allow_unreviewed_exception: options.allowUnreviewedException,
        p_exception_reason: options.allowUnreviewedException ? options.reason.trim() : null,
      });
      if (error) throw error;
      const res = data as {
        succeeded: number;
        failed: number;
        errors: Array<{ od_id: string; error: string }>;
      };
      toast.success(`Batch processed: ${res.succeeded} approved, ${res.failed} failed.`);
      clearSelection();
      return {
        total: candidateList.length,
        succeeded: res.succeeded,
        failed: res.failed,
        blockedUnviewed: 0,
        results: (res.errors ?? []).map((e) => ({ id: e.od_id, status: 'failed', error: e.error })),
      };
    } catch (err) {
      toast.error(extractErrorMessage(err, 'Intelligent bulk approval failed.'));
      return undefined;
    } finally {
      setBulkBusy(false);
    }
  };

  const runBulkApprove = async (
    candidateList: OdApplication[],
    remarks?: string,
  ): Promise<BulkResultSummary | undefined> => {
    const eligible = candidateList.filter((o) => isProofViewed(o));
    const blockedUnviewed = candidateList.length - eligible.length;
    if (eligible.length === 0) {
      toast.error('Open and review supporting proofs before bulk approving.');
      return undefined;
    }

    setBulkBusy(true);
    try {
      const { data, error } = await supabase.rpc('bulk_decide_od_records', {
        p_od_record_ids: eligible.map((o) => o.id),
        p_role: activeRole,
        p_decision: 'approve',
        p_remarks: remarks ?? `Bulk approved by ${activeRole}`,
      });
      if (error) throw error;
      const res = data as {
        total: number;
        succeeded: number;
        failed: number;
        results: Array<{ id: string; status: string; error?: string }>;
      };
      toast.success(`Bulk approval complete: ${res.succeeded} succeeded, ${res.failed} failed.`);
      clearSelection();
      return {
        ...res,
        blockedUnviewed,
      };
    } catch (err) {
      toast.error(extractErrorMessage(err, 'Bulk approval failed.'));
      return undefined;
    } finally {
      setBulkBusy(false);
    }
  };

  return {
    isProofViewed,
    openProofViewer,
    viewerState,
    setViewerOpen: (open: boolean) => setViewerState((prev) => ({ ...prev, open })),
    handleViewerViewed,
    selectedIds,
    toggleSelect,
    selectAllPage,
    selectAllFiltered,
    clearSelection,
    runBulkApprove,
    runIntelligentBulkApprove,
    bulkBusy,
  };
}
