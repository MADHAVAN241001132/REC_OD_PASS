import { BookOpen, Building2, GraduationCap, Users } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import type {
  AcademicClass,
  Department,
  FacultyMember,
  StudentRecord,
  Subject,
} from '@/types/domain';

export function StudentCard({
  student,
  actions,
}: {
  student: StudentRecord;
  actions?: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-border-subtle bg-surface-white p-4 shadow-rec-card flex flex-col justify-between gap-3">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-rec-lavender text-primary-container font-bold text-sm">
            {student.full_name.slice(0, 2).toUpperCase()}
          </div>
          <div className="min-w-0">
            <h4 className="text-sm font-bold text-text-primary truncate">{student.full_name}</h4>
            <p className="font-inter text-xs font-semibold text-primary-container">
              {student.roll_no}
            </p>
          </div>
        </div>
        <Badge variant={student.is_active ? 'approved' : 'muted'}>
          {student.is_active ? 'Active' : 'Inactive'}
        </Badge>
      </div>

      <div className="grid grid-cols-2 gap-2 rounded-lg bg-surface-container-low p-2.5 text-xs">
        <div>
          <span className="block text-[10px] uppercase text-text-muted">Department</span>
          <span className="font-semibold text-text-primary truncate block">
            {student.department_name || '-'}
          </span>
        </div>
        <div>
          <span className="block text-[10px] uppercase text-text-muted">Class</span>
          <span className="font-semibold text-text-primary">
            Year {student.year_of_study} • Sec {student.section}
          </span>
        </div>
      </div>

      {actions && <div className="flex flex-wrap gap-2 pt-1">{actions}</div>}
    </div>
  );
}

export function FacultyCard({
  faculty,
  actions,
}: {
  faculty: FacultyMember;
  actions?: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-border-subtle bg-surface-white p-4 shadow-rec-card flex flex-col justify-between gap-3">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-rec-lavender text-primary-container">
            <GraduationCap className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h4 className="text-sm font-bold text-text-primary truncate">{faculty.full_name}</h4>
            <p className="font-inter text-xs font-semibold text-primary-container">
              {faculty.staff_id} • {faculty.designation}
            </p>
          </div>
        </div>
        <Badge variant={faculty.is_active ? 'approved' : 'muted'}>
          {faculty.is_active ? 'Active' : 'Inactive'}
        </Badge>
      </div>

      <div className="rounded-lg bg-surface-container-low p-2.5 text-xs space-y-1">
        <div className="flex justify-between gap-2">
          <span className="text-text-muted">Department</span>
          <span className="font-semibold text-text-primary truncate">
            {faculty.department_name || '-'}
          </span>
        </div>
        <div className="flex justify-between gap-2">
          <span className="text-text-muted">Email</span>
          <span className="font-medium text-text-primary truncate">{faculty.email}</span>
        </div>
      </div>

      {actions && <div className="flex flex-wrap gap-2 pt-1">{actions}</div>}
    </div>
  );
}

export function DepartmentCard({
  department,
  actions,
}: {
  department: Department;
  actions?: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-border-subtle bg-surface-white p-4 shadow-rec-card flex flex-col justify-between gap-3">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary-container text-white font-inter text-xs font-bold">
            {department.code}
          </div>
          <div className="min-w-0">
            <h4 className="text-sm font-bold text-text-primary leading-snug">
              {department.name}
            </h4>
            <p className="text-xs text-text-muted">{department.short_name}</p>
          </div>
        </div>
        <Badge variant={department.is_active ? 'approved' : 'muted'}>
          {department.is_active ? 'Active' : 'Inactive'}
        </Badge>
      </div>

      <div className="grid grid-cols-3 gap-2 rounded-lg bg-surface-container-low p-2.5 text-center text-xs">
        <div>
          <span className="block font-bold text-primary">{department.student_count ?? 0}</span>
          <span className="text-[10px] text-text-muted">Students</span>
        </div>
        <div>
          <span className="block font-bold text-primary">{department.faculty_count ?? 0}</span>
          <span className="text-[10px] text-text-muted">Faculty</span>
        </div>
        <div>
          <span className="block font-bold text-primary">{department.class_count ?? 0}</span>
          <span className="text-[10px] text-text-muted">Classes</span>
        </div>
      </div>

      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function ClassCard({
  academicClass,
  actions,
}: {
  academicClass: AcademicClass;
  actions?: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-border-subtle bg-surface-white p-4 shadow-rec-card flex flex-col justify-between gap-3">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-rec-lavender text-primary-container">
            <Users className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <h4 className="text-sm font-bold text-text-primary">{academicClass.display_name}</h4>
            <p className="text-xs text-text-muted truncate">
              {academicClass.department_name || 'Department'}
            </p>
          </div>
        </div>
        <Badge variant={academicClass.has_published_timetable ? 'approved' : 'pending'}>
          {academicClass.has_published_timetable ? 'TT Published' : 'No Timetable'}
        </Badge>
      </div>

      <div className="grid grid-cols-2 gap-2 rounded-lg bg-surface-container-low p-2.5 text-xs">
        <div>
          <span className="text-text-muted block text-[10px] uppercase">Students</span>
          <span className="font-bold text-text-primary">{academicClass.student_count ?? 0}</span>
        </div>
        <div>
          <span className="text-text-muted block text-[10px] uppercase">Subjects</span>
          <span className="font-bold text-text-primary">{academicClass.subject_count ?? 0}</span>
        </div>
      </div>

      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function SubjectCard({
  subject,
  actions,
}: {
  subject: Subject;
  actions?: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-border-subtle bg-surface-white p-4 shadow-rec-card flex flex-col justify-between gap-3">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-rec-lavender text-primary-container">
            <BookOpen className="h-5 w-5" />
          </div>
          <div className="min-w-0">
            <span className="font-inter text-xs font-bold text-primary-container">
              {subject.subject_code}
            </span>
            <h4 className="text-sm font-bold text-text-primary leading-snug">
              {subject.subject_name}
            </h4>
          </div>
        </div>
        <Badge variant="lavender">{subject.subject_type.toUpperCase()}</Badge>
      </div>

      <div className="flex items-center justify-between text-xs text-text-muted border-t border-surface-container pt-2">
        <span className="inline-flex items-center gap-1 truncate">
          <Building2 className="h-3.5 w-3.5 shrink-0" />
          {subject.department_name || 'Department'}
        </span>
        <span>Year {subject.year_of_study}</span>
      </div>

      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}
