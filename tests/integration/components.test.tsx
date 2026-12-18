import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider } from '@/contexts/AuthContext';
import { LoginPage } from '@/features/authentication/LoginPage';
import { ApprovalRequestCard, DigitalPassCard } from '@/components/shared/cards';
import { TimePicker12h } from '@/components/shared/TimePicker12h';
import { extractErrorMessage } from '@/lib/utils';
import type { OdApplication, OdPass } from '@/types/domain';

function wrap(ui: React.ReactNode) {
  const qc = new QueryClient();
  return (
    <QueryClientProvider client={qc}>
      <AuthProvider>
        <MemoryRouter>{ui}</MemoryRouter>
      </AuthProvider>
    </QueryClientProvider>
  );
}

describe('PassProof UI Components', () => {
  it('LoginPage renders unified login without role-selection tabs and shows restricted notice', () => {
    render(wrap(<LoginPage />));
    expect(screen.getByText('PassProof')).toBeInTheDocument();
    expect(screen.getByText('Access restricted to authorized users only.')).toBeInTheDocument();
    expect(screen.getByLabelText(/Email \/ Roll Number \/ Staff ID/i)).toBeInTheDocument();
    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument();
  });

  it('ApprovalRequestCard enforces HOD proof-viewed and digital signature preconditions before enabling Sign & Approve', () => {
    const sampleOd: OdApplication = {
      id: 'od-1',
      od_type: 'individual',
      application_category: 'advance',
      student_id: 'stu-1',
      student_name: 'Karthik R',
      roll_no: 'DEMO-STU-001',
      department_id: 'd-1',
      department_name: 'Computer Science',
      class_id: 'c-1',
      event_id: null,
      event_or_activity_name: 'IITM Symposium',
      reason: 'Paper presentation',
      start_date: '2026-12-01',
      end_date: '2026-12-01',
      start_time: '09:00',
      end_time: '16:00',
      status: 'pending_hod',
      current_revision: 1,
      reapply_count: 0,
      parent_od_record_id: null,
      root_od_record_id: null,
      department_head_id: 'dh-1',
      department_approved_at: null,
      hod_id: null,
      hod_approved_at: null,
      hod_letter_path: null,
      rejection_reason: null,
      rejected_role: null,
      rejected_at: null,
      created_at: new Date().toISOString(),
    };

    const { rerender } = render(
      <ApprovalRequestCard
        od={sampleOd}
        mode="hod"
        proofViewed={false}
        hasActiveSignature={false}
        onViewProof={vi.fn()}
        onApprove={vi.fn()}
        onReject={vi.fn()}
      />,
    );

    expect(screen.getByRole('button', { name: /Approve & Digitally Sign/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /View Proof/i })).toBeInTheDocument();

    rerender(
      <ApprovalRequestCard
        od={sampleOd}
        mode="hod"
        proofViewed={true}
        hasActiveSignature={true}
        onViewProof={vi.fn()}
        onApprove={vi.fn()}
        onReject={vi.fn()}
      />,
    );

    expect(screen.getByRole('button', { name: /Viewed/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Approve & Digitally Sign/i })).toBeEnabled();
  });

  it('DigitalPassCard renders a genuine SVG QR code and official pass details', () => {
    const pass: OdPass = {
      id: 'p-1',
      pass_id: 'OD-2026-CSE-0001',
      verification_token: 'tok-abc123',
      od_record_id: 'od-1',
      student_id: 'stu-1',
      student_name: 'Karthik R',
      roll_no: 'DEMO-STU-001',
      od_type: 'individual',
      application_category: 'advance',
      event_or_activity_name: 'SIH Finals',
      reason: 'Finalist',
      start_date: '2026-12-01',
      end_date: '2026-12-01',
      start_time: '08:30',
      end_time: '17:30',
      hod_name: 'Dr. Revathi M',
      approved_at: new Date().toISOString(),
      is_revoked: false,
      revoked_at: null,
    };

    const { container } = render(<DigitalPassCard pass={pass} />);
    expect(screen.getByText('OD-2026-CSE-0001')).toBeInTheDocument();
    expect(container.querySelector('svg path')).toBeInTheDocument();
  });

  it('TimePicker12h converts AM/PM selections to normalized 24h HH:MM', async () => {
    const onChange = vi.fn();
    render(<TimePicker12h id="tp" label="End Time" value="09:00" onChange={onChange} />);
    await userEvent.selectOptions(screen.getByLabelText('End Time AM or PM'), 'PM');
    expect(onChange).toHaveBeenCalledWith('21:00');
  });

  it('extractErrorMessage translates PostgreSQL constraints into user-friendly messages', () => {
    expect(
      extractErrorMessage({
        code: '23502',
        message: 'null value in column "academic_year_id" of relation "mentor_groups" violates not-null constraint',
      }),
    ).toBe('Select an academic year before creating the mentor group.');

    expect(
      extractErrorMessage({
        code: '23503',
        message: 'insert or update on table "mentor_groups" violates foreign key constraint',
      }),
    ).toContain('invalid or no longer exists');

    expect(
      extractErrorMessage({
        code: '42501',
        message: 'new row violates row-level security policy',
      }),
    ).toBe('You do not have permission to perform this action.');
  });
});
