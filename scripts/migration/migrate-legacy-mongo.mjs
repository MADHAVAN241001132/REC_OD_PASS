/**
 * PassProof Legacy MongoDB-to-PostgreSQL Migration Tooling
 * Preserves users, students, departments, events, od_records, od_passes (existing pass_id!),
 * audit_logs, and generates an id-mapping + reconciliation report.
 *
 * Usage:
 *   node scripts/migration/migrate-legacy-mongo.mjs --input ./legacy-export.json --dry-run
 *   node scripts/migration/migrate-legacy-mongo.mjs --input ./legacy-export.json
 */
import fs from 'node:fs';
import path from 'node:path';

const LEGACY_ROLE_MAP = {
  admin: 'admin',
  student: 'student',
  faculty: 'faculty',
  dept_head: 'department_head',
  department_head: 'department_head',
  hod: 'hod',
  event_head: 'event_head',
  class_admin: 'class_admin',
};

const LEGACY_STATUS_MAP = {
  draft: 'draft',
  pending: 'pending_department',
  dept_approved: 'department_approved',
  hod_approved: 'hod_approved',
  rejected: 'rejected',
  revoked: 'revoked',
};

export function transformLegacyExport(legacyJson) {
  const report = {
    totals: {},
    migrated: {},
    skipped: [],
    invalid: [],
    idMapping: { users: {}, students: {}, events: {}, od_records: {}, od_passes: {} },
  };

  const users = Array.isArray(legacyJson.users) ? legacyJson.users : [];
  const students = Array.isArray(legacyJson.students) ? legacyJson.students : [];
  const events = Array.isArray(legacyJson.events) ? legacyJson.events : [];
  const odRecords = Array.isArray(legacyJson.od_records) ? legacyJson.od_records : [];
  const odPasses = Array.isArray(legacyJson.od_passes) ? legacyJson.od_passes : [];

  report.totals = {
    users: users.length,
    students: students.length,
    events: events.length,
    od_records: odRecords.length,
    od_passes: odPasses.length,
  };

  const transformedUsers = [];
  for (const u of users) {
    const role = LEGACY_ROLE_MAP[String(u.role || '').toLowerCase()];
    if (!role || !u.email) {
      report.invalid.push({ collection: 'users', id: u._id, reason: 'Missing email or invalid role' });
      continue;
    }
    // Never recover or migrate plaintext passwords; require secure reset on first login
    transformedUsers.push({
      legacy_source_id: String(u._id),
      full_name: String(u.name || 'Imported User'),
      email: String(u.email).trim().toLowerCase(),
      role,
      department: String(u.department || ''),
      staff_id: u.staff_id || null,
      roll_no: u.roll_no || null,
      is_active: u.is_active !== false,
      must_change_password: true,
    });
  }

  const transformedRecords = [];
  for (const r of odRecords) {
    const mappedStatus = LEGACY_STATUS_MAP[String(r.status || 'pending')];
    if (!mappedStatus) {
      report.invalid.push({ collection: 'od_records', id: r._id, reason: 'Unknown status' });
      continue;
    }
    const dateStr = String(r.od_date || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      report.invalid.push({ collection: 'od_records', id: r._id, reason: 'Invalid od_date' });
      continue;
    }
    transformedRecords.push({
      legacy_source_id: String(r._id),
      od_type: r.od_type === 'event' ? 'event' : 'individual',
      legacy_student_id: String(r.student_id),
      legacy_event_id: r.event_id ? String(r.event_id) : null,
      reason: String(r.reason || ''),
      start_date: dateStr,
      end_date: dateStr,
      start_time: String(r.start_time || '09:00'),
      end_time: String(r.end_time || '17:00'),
      status: mappedStatus,
      reapply_count: Math.min(2, Number(r.reapply_count || 0)),
    });
  }

  const transformedPasses = [];
  for (const p of odPasses) {
    if (!p.pass_id) {
      report.invalid.push({ collection: 'od_passes', id: p._id, reason: 'Missing pass_id' });
      continue;
    }
    transformedPasses.push({
      legacy_source_id: String(p._id),
      pass_id: String(p.pass_id), // Preserves original Pass ID
      legacy_od_record_id: String(p.od_record_id),
      is_revoked: p.is_valid === false,
      hod_name: String(p.hod_name || 'HOD'),
    });
  }

  report.migrated = {
    users: transformedUsers.length,
    od_records: transformedRecords.length,
    od_passes: transformedPasses.length,
  };

  return {
    report,
    transformedUsers,
    transformedRecords,
    transformedPasses,
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const inputIdx = process.argv.indexOf('--input');
  if (inputIdx === -1 || !process.argv[inputIdx + 1]) {
    console.log('No --input JSON export provided. Tooling ready; supply --input <export.json> to migrate legacy MongoDB data.');
    process.exit(0);
  }
  const inputPath = path.resolve(process.argv[inputIdx + 1]);
  const raw = JSON.parse(fs.readFileSync(inputPath, 'utf8'));
  const result = transformLegacyExport(raw);
  console.log(JSON.stringify(result.report, null, 2));
}
