import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Save, UserCog } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { extractErrorMessage } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

export interface EditableStudentRecord {
  id: string;
  roll_no: string;
  full_name: string;
  email?: string | null;
  phone_number?: string | null;
  guardian_phone?: string | null;
  date_of_birth?: string | null;
  address?: string | null;
  year_of_study?: number | null;
  section?: string | null;
  last_edited_at?: string | null;
  last_edited_by_role?: string | null;
}

export function EditStudentModal({
  student,
  roleScope,
  open,
  onOpenChange,
  onSaved,
}: {
  student: EditableStudentRecord | null;
  roleScope: 'admin' | 'hod' | 'ahod' | 'class_incharge' | 'mentor';
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved?: () => void;
}) {
  const queryClient = useQueryClient();
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [guardianPhone, setGuardianPhone] = useState('');
  const [dob, setDob] = useState('');
  const [address, setAddress] = useState('');
  const [yearOfStudy, setYearOfStudy] = useState('');
  const [section, setSection] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!student) return;
    setFullName(student.full_name || '');
    setEmail(student.email || '');
    setPhone(student.phone_number || '');
    setGuardianPhone(student.guardian_phone || '');
    setDob(student.date_of_birth ? String(student.date_of_birth).slice(0, 10) : '');
    setAddress(student.address || '');
    setYearOfStudy(student.year_of_study ? String(student.year_of_study) : '');
    setSection(student.section || '');
  }, [student]);

  if (!student) return null;

  const canEditDeptFields = roleScope === 'admin' || roleScope === 'hod' || roleScope === 'ahod';
  const canEditYear = roleScope === 'admin';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (fullName.trim().length < 2) {
      toast.error('Student name must be at least 2 characters.');
      return;
    }
    setSaving(true);
    try {
      const { error } = await supabase.rpc('update_student_details', {
        p_student_id: student.id,
        p_full_name: fullName.trim(),
        p_email: canEditDeptFields ? email.trim() || null : null,
        p_phone_number: phone.trim() || null,
        p_guardian_phone: guardianPhone.trim() || null,
        p_date_of_birth: dob || null,
        p_address: address.trim() || null,
        p_year_of_study: canEditYear && yearOfStudy ? Number(yearOfStudy) : null,
        p_section: canEditDeptFields ? section.trim() || null : null,
      });
      if (error) throw error;

      await queryClient.invalidateQueries({ queryKey: ['students-list'] });
      await queryClient.invalidateQueries({ queryKey: ['ahod-students'] });
      await queryClient.invalidateQueries({ queryKey: ['ci-class-students'] });
      await queryClient.invalidateQueries({ queryKey: ['mentor-mentees'] });
      toast.success(`Updated details for ${fullName.trim()} (${student.roll_no}).`);
      onSaved?.();
      onOpenChange(false);
    } catch (err) {
      toast.error(extractErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <UserCog className="h-4 w-4 text-[#681B91]" />
            Edit Student Details
          </DialogTitle>
          <DialogDescription>
            Register No: <span className="font-mono font-bold text-primary">{student.roll_no}</span> (locked)
            {student.last_edited_at && (
              <span className="block text-[11px] mt-0.5">
                Last modified: {new Date(student.last_edited_at).toLocaleString('en-IN')}
                {student.last_edited_by_role ? ` (${student.last_edited_by_role})` : ''}
              </span>
            )}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-3 text-xs">
          <div className="space-y-1">
            <Label htmlFor="stu-edit-name">Full Name</Label>
            <Input
              id="stu-edit-name"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              required
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="stu-edit-phone">Student Phone</Label>
              <Input
                id="stu-edit-phone"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+91 9876543210"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="stu-edit-guardian">Parent / Guardian Phone</Label>
              <Input
                id="stu-edit-guardian"
                value={guardianPhone}
                onChange={(e) => setGuardianPhone(e.target.value)}
                placeholder="+91 9876543210"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="stu-edit-dob">Date of Birth</Label>
              <Input
                id="stu-edit-dob"
                type="date"
                value={dob}
                onChange={(e) => setDob(e.target.value)}
              />
            </div>
            {canEditDeptFields && (
              <div className="space-y-1">
                <Label htmlFor="stu-edit-email">Email</Label>
                <Input
                  id="stu-edit-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
            )}
          </div>

          {canEditDeptFields && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {canEditYear && (
                <div className="space-y-1">
                  <Label htmlFor="stu-edit-year">Year of Study</Label>
                  <select
                    id="stu-edit-year"
                    value={yearOfStudy}
                    onChange={(e) => setYearOfStudy(e.target.value)}
                    className="h-10 w-full rounded-lg border border-border-subtle bg-surface-white px-3 text-xs"
                  >
                    <option value="1">1st Year</option>
                    <option value="2">2nd Year</option>
                    <option value="3">3rd Year</option>
                    <option value="4">4th Year</option>
                  </select>
                </div>
              )}
              <div className="space-y-1">
                <Label htmlFor="stu-edit-section">Section</Label>
                <Input
                  id="stu-edit-section"
                  value={section}
                  onChange={(e) => setSection(e.target.value)}
                  placeholder="A"
                />
              </div>
            </div>
          )}

          <div className="space-y-1">
            <Label htmlFor="stu-edit-address">Address</Label>
            <Input
              id="stu-edit-address"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="Residential address"
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" size="sm" disabled={saving}>
              <Save className="h-3.5 w-3.5" />
              {saving ? 'Saving...' : 'Save Student Details'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
