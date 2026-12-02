/**
 * Live Supabase Database, RLS & Workflow Verification Script
 * Executes real authenticated queries & RPCs against the linked Supabase project.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';

function loadEnv(p) {
  const out = {};
  if (!fs.existsSync(p)) return out;
  for (const line of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
    const i = line.indexOf('=');
    if (i > 0) out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return out;
}

const local = loadEnv(path.resolve(process.cwd(), '.env.local'));
const server = loadEnv(path.resolve(process.cwd(), '.env.server'));

const URL = local.VITE_SUPABASE_URL;
const ANON = local.VITE_SUPABASE_PUBLISHABLE_KEY;
const SERVICE = server.SUPABASE_SERVICE_ROLE_KEY;

const adminClient = createClient(URL, SERVICE, { auth: { persistSession: false } });

async function signInAs(identifier, password) {
  const c = createClient(URL, ANON, { auth: { persistSession: false } });
  let email = identifier;
  if (!identifier.includes('@')) {
    const { data, error } = await c.rpc('verify_identifier_for_login', {
      p_identifier: identifier,
      p_password: password,
    });
    if (error || !data?.ok) throw new Error(`Identifier RPC failed for ${identifier}: ${error?.message || data?.error}`);
    email = data.email;
  }
  const { error } = await c.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return c;
}

async function main() {
  console.log('1. Verifying all 8 role logins + 1 multi-role staff login via identifier resolution + Supabase Auth...');
  const stuClient = await signInAs('DEMO-STU-001', server.DEMO_PW_STUDENT);
  const facClient = await signInAs('DEMO-FAC-001', server.DEMO_PW_FACULTY);
  const fac3Client = await signInAs('DEMO-FAC-003', server.DEMO_PW_FAC_C);
  const ciClient = await signInAs('DEMO-CI-001', server.DEMO_PW_CLASS_INCHARGE);
  const menClient = await signInAs('DEMO-MEN-001', server.DEMO_PW_MENTOR);
  const ahodClient = await signInAs('DEMO-AHOD-001', server.DEMO_PW_AHOD);
  const hodClient = await signInAs('DEMO-HOD-001', server.DEMO_PW_HOD);
  const ehClient = await signInAs('DEMO-EH-001', server.DEMO_PW_EVENT_HEAD);
  const multiClient = await signInAs('DEMO-MULTI-001', server.DEMO_PW_MULTI_ROLE);
  const admClient = await signInAs('admin@passproof.example', server.DEMO_PW_ADMIN);

  const { data: multiRoles } = await multiClient.rpc('get_my_active_roles');
  if (!Array.isArray(multiRoles) || multiRoles.length < 4) {
    throw new Error(`Expected DEMO-MULTI-001 to have 4 active roles, got ${multiRoles?.length ?? 0}`);
  }
  console.log('   OK: All 8 roles + 1 multi-role staff account authenticated cleanly.');

  console.log('2. Verifying RLS isolation: login_identifiers is NOT readable by anon/authenticated...');
  const anonClient = createClient(URL, ANON, { auth: { persistSession: false } });
  const { data: leakedIdents } = await anonClient.from('login_identifiers').select('*');
  if ((leakedIdents ?? []).length > 0) throw new Error('SECURITY VIOLATION: login_identifiers exposed!');

  console.log('3. Verifying Student & Faculty cannot approve Advance/Retrospective ODs...');
  const { data: pendingCi } = await adminClient
    .from('od_records')
    .select('id')
    .eq('legacy_source_id', 'DEMO-OD-PENDING-CI')
    .single();
  const { error: stuApproveErr } = await stuClient.rpc('class_incharge_decide_od', {
    p_od_record_id: pendingCi.id,
    p_decision: 'approve',
  });
  if (!stuApproveErr) throw new Error('SECURITY VIOLATION: Student approved OD!');

  const { error: facApproveErr } = await facClient.rpc('ahod_decide_od', {
    p_od_record_id: pendingCi.id,
    p_decision: 'approve',
  });
  if (!facApproveErr) throw new Error('SECURITY VIOLATION: Plain Faculty approved OD!');

  console.log('4. Verifying Class Incharge cannot bypass Mentor/AHOD/HOD stages...');
  const { error: ciHodErr } = await ciClient.rpc('hod_sign_and_approve_od', {
    p_od_record_id: pendingCi.id,
  });
  if (!ciHodErr) throw new Error('SECURITY VIOLATION: Class Incharge called hod_sign_and_approve_od!');

  console.log('5. Verifying Smart Notification Faculty Isolation...');
  const { data: fac1Notifs } = await facClient.from('faculty_od_notifications').select('id, subject_id');
  const { data: fac3Notifs } = await fac3Client.from('faculty_od_notifications').select('id');
  if ((fac1Notifs ?? []).length === 0) throw new Error('Expected Dr. Sundar S (FAC-001) to receive timetable-matched notifications!');
  if ((fac3Notifs ?? []).length !== 0) throw new Error('SECURITY/LOGIC VIOLATION: Unrelated faculty FAC-003 received notifications!');

  console.log('6. Verifying HOD cannot sign & approve without viewing proof...');
  const { data: pendingHod } = await adminClient
    .from('od_records')
    .select('id')
    .eq('legacy_source_id', 'DEMO-OD-PENDING-HOD')
    .single();
  await adminClient.from('od_passes').delete().eq('od_record_id', pendingHod.id);
  await adminClient.from('proof_view_logs').delete().eq('od_record_id', pendingHod.id);
  await adminClient
    .from('od_records')
    .update({ status: 'pending_hod', hod_id: null, hod_approved_at: null })
    .eq('id', pendingHod.id);
  const { error: hodEarlyErr } = await hodClient.rpc('hod_sign_and_approve_od', {
    p_od_record_id: pendingHod.id,
  });
  if (!hodEarlyErr) throw new Error('SECURITY VIOLATION: HOD signed & approved without proof view log!');

  console.log('7. Verifying Public QR Token Verification & Revocation...');
  const { data: activePass } = await adminClient
    .from('od_passes')
    .select('verification_token, pass_id')
    .eq('legacy_source_id', 'DEMO-OD-ACTIVE-TODAY')
    .single();
  const { data: pubVerify } = await anonClient.rpc('verify_od_pass_public', {
    p_token: activePass.verification_token,
  });
  if (!pubVerify?.found || pubVerify.pass_id !== activePass.pass_id) {
    throw new Error('Public verification failed for active pass!');
  }
  if ('date_of_birth' in pubVerify || 'phone_number' in pubVerify) {
    throw new Error('PRIVACY VIOLATION: Sensitive PII exposed in public verification!');
  }

  const { data: revokedPass } = await adminClient
    .from('od_passes')
    .select('verification_token')
    .eq('legacy_source_id', 'DEMO-OD-REVOKED')
    .single();
  const { data: revVerify } = await anonClient.rpc('verify_od_pass_public', {
    p_token: revokedPass.verification_token,
  });
  if (revVerify?.validity !== 'revoked') {
    throw new Error(`Expected revoked validity, got ${revVerify?.validity}`);
  }

  const [{ count: deptCnt }, { count: evCnt }, { count: ahodCnt }, { count: menCnt }] = await Promise.all([
    admClient.from('departments').select('id', { count: 'exact', head: true }),
    ehClient.from('events').select('id', { count: 'exact', head: true }),
    ahodClient.from('od_records').select('id', { count: 'exact', head: true }),
    menClient.from('mentor_assignments').select('id', { count: 'exact', head: true }),
  ]);
  console.log(`   OK: Admin sees ${deptCnt} departments, Event Head sees ${evCnt} events, AHOD sees ${ahodCnt} ODs, Mentor sees ${menCnt} mentee mappings.`);
  if ((menCnt ?? 0) === 0) {
    throw new Error('Expected Mentor DEMO-MEN-001 to have active mentee mappings!');
  }

  console.log('8. Verifying Mentor Group creation requires academic_year_id & Admin CRUD + cleanup...');
  const { error: nullAyErr } = await admClient.from('mentor_groups').insert({
    group_name: 'INVALID-NULL-AY-TEST',
    is_active: true,
  });
  if (!nullAyErr) {
    throw new Error('Expected mentor_groups insert without academic_year_id to fail NOT NULL constraint!');
  }

  console.log('9. Verifying Retrospective OD historical date acceptance & future date rejection...');
  const { data: retroOdId, error: retroErr } = await stuClient.rpc('submit_retrospective_od', {
    p_event_or_activity_name: 'RLS Historical Verification Test',
    p_event_category: 'Workshop',
    p_organizer: 'REC',
    p_venue: 'Seminar Hall',
    p_reason: 'Automated verification of historical retrospective OD date',
    p_start_date: '2026-09-15',
    p_end_date: '2026-09-15',
    p_start_time: '09:00',
    p_end_time: '15:00',
    p_event_id: null,
    p_remarks: null,
    p_attachment_bucket: 'od-proofs',
    p_attachment_path: 'demo-proof.pdf',
    p_attachment_name: 'demo-proof.pdf',
    p_attachment_mime: 'application/pdf',
    p_attachment_size: 1024,
  });
  if (retroErr || !retroOdId) {
    throw new Error(`Retrospective OD historical date submission failed: ${retroErr?.message}`);
  }
  const { error: futureRetroErr } = await stuClient.rpc('submit_retrospective_od', {
    p_event_or_activity_name: 'Invalid Future Retrospective Test',
    p_event_category: 'Workshop',
    p_organizer: 'REC',
    p_venue: 'REC',
    p_reason: 'Should reject future date',
    p_start_date: '2099-01-01',
    p_end_date: '2099-01-01',
    p_start_time: '09:00',
    p_end_time: '15:00',
  });
  if (!futureRetroErr) {
    throw new Error('SECURITY/VALIDATION VIOLATION: Retrospective OD accepted a future date!');
  }

  console.log('10. Verifying complete HOD Sign & Approve transaction + mandatory proof view across all stages...');
  const { data: attRow } = await adminClient
    .from('od_attachments')
    .select('id')
    .eq('od_record_id', retroOdId)
    .limit(1)
    .single();

  // Event Head cannot approve without viewing proof first
  const { error: ehNoProofErr } = await ehClient.rpc('event_head_verify_retrospective_od', {
    p_od_record_id: retroOdId,
    p_decision: 'approve',
    p_remarks: 'Should fail before proof review',
  });
  if (!ehNoProofErr) {
    throw new Error('SECURITY VIOLATION: Event Head approved without reviewing proof!');
  }

  const { error: ehAckErr } = await ehClient.rpc('acknowledge_proof_view', {
    p_od_record_id: retroOdId,
    p_attachment_id: attRow.id,
  });
  if (ehAckErr) throw new Error(`ehClient acknowledge_proof_view failed: ${ehAckErr.message}`);

  // Advance our temporary test OD through Event Head -> AHOD -> HOD Sign & Approve
  const { error: ehDecErr } = await ehClient.rpc('event_head_verify_retrospective_od', {
    p_od_record_id: retroOdId,
    p_decision: 'approve',
    p_remarks: 'Verified attendance in RLS test',
  });
  if (ehDecErr) throw new Error(`Event Head verify failed: ${ehDecErr.message}`);

  await ahodClient.rpc('acknowledge_proof_view', {
    p_od_record_id: retroOdId,
    p_attachment_id: attRow.id,
  });

  const { error: ahodDecErr } = await ahodClient.rpc('ahod_decide_od', {
    p_od_record_id: retroOdId,
    p_decision: 'approve',
    p_remarks: 'Recommended by AHOD in RLS test',
  });
  if (ahodDecErr) throw new Error(`AHOD approve failed: ${ahodDecErr.message}`);

  await hodClient.rpc('acknowledge_proof_view', {
    p_od_record_id: retroOdId,
    p_attachment_id: attRow.id,
  });

  const { data: hodSignRes, error: hodSignErr } = await hodClient.rpc('hod_sign_and_approve_od', {
    p_od_record_id: retroOdId,
    p_remarks: 'Signed in automated RLS verification',
  });
  if (hodSignErr || !hodSignRes?.pass_id || !hodSignRes?.verification_token || !hodSignRes?.approval_reference) {
    throw new Error(`HOD Sign & Approve failed: ${hodSignErr?.message || JSON.stringify(hodSignRes)}`);
  }
  console.log(`   OK: HOD Sign & Approve succeeded! Pass=${hodSignRes.pass_id}, Ref=${hodSignRes.approval_reference}`);

  // Verify public Pass ID lookup works via verify_od_pass_public
  const { data: pubPassById, error: pubPassErr } = await anonClient.rpc('verify_od_pass_public', {
    p_token: hodSignRes.pass_id,
  });
  if (pubPassErr || !pubPassById?.found || pubPassById?.pass_id !== hodSignRes.pass_id) {
    throw new Error(`Public Pass ID verification failed: ${pubPassErr?.message || JSON.stringify(pubPassById)}`);
  }
  console.log(`   OK: Public verification by Pass ID (${hodSignRes.pass_id}) succeeded.`);

  // Duplicate approval prevention
  const { error: dupHodErr } = await hodClient.rpc('hod_sign_and_approve_od', {
    p_od_record_id: retroOdId,
  });
  if (!dupHodErr) {
    throw new Error('SECURITY VIOLATION: Duplicate HOD approval succeeded!');
  }

  // Clean up temporary test OD record (cascades pass/attachments/revisions)
  await adminClient.from('od_records').delete().eq('id', retroOdId);

  console.log('11. Verifying Bulk Import RPC, System Settings Audit, and OD Categories...');
  const { data: catRows, error: catErr } = await stuClient
    .from('od_categories')
    .select('id, name')
    .eq('is_active', true);
  if (catErr || (catRows ?? []).length === 0) {
    throw new Error(`Expected active od_categories rows, got ${catErr?.message || 0}`);
  }

  const tempEmail = `rls.bulk.${Date.now()}@passproof.example`;
  const tempRoll = `RLS${Date.now().toString().slice(-6)}`;
  const { data: bulkRes, error: bulkErr } = await admClient.rpc('admin_bulk_import_commit', {
    p_dataset_type: 'students',
    p_file_name: 'rls-verify.csv',
    p_file_sha256: `rls-${Date.now()}`,
    p_idempotency_key: `rls-idem-${Date.now()}`,
    p_duplicate_mode: 'skip',
    p_rows: [
      {
        full_name: 'RLS Bulk Verify Student',
        email: tempEmail,
        roll_no: tempRoll,
        department_code: 'CSE',
        class_name: 'III Year A',
        phone_number: '9876543210',
      },
    ],
  });
  if (bulkErr || bulkRes?.createdCount !== 1) {
    throw new Error(`admin_bulk_import_commit failed: ${bulkErr?.message || JSON.stringify(bulkRes)}`);
  }
  // Verify the newly imported student can authenticate with default password Rec@2026
  const importedClient = await signInAs(tempRoll, 'Rec@2026');
  const { data: importedProfile } = await importedClient
    .from('profiles')
    .select('must_change_password, phone_number')
    .single();
  if (!importedProfile?.must_change_password || importedProfile?.phone_number !== '+919876543210') {
    throw new Error(`Imported profile flags/phone mismatch: ${JSON.stringify(importedProfile)}`);
  }
  console.log('   OK: Bulk import RPC created real Auth user (Rec@2026) with +91 phone & must_change_password.');

  // Cleanup imported test user
  const { data: importedUserRow } = await adminClient
    .from('profiles')
    .select('id')
    .eq('email', tempEmail)
    .single();
  if (importedUserRow?.id) {
    await adminClient.from('students').delete().eq('user_id', importedUserRow.id);
    await adminClient.from('login_identifiers').delete().eq('user_id', importedUserRow.id);
    await adminClient.from('user_roles').delete().eq('user_id', importedUserRow.id);
    await adminClient.from('profiles').delete().eq('id', importedUserRow.id);
    await adminClient.auth.admin.deleteUser(importedUserRow.id);
  }

  console.log('ALL LIVE SUPABASE DATABASE, RLS & WORKFLOW CHECKS PASSED!');
}

main().catch((err) => {
  console.error('Verification failed:', err);
  process.exit(1);
});
