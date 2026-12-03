import fs from 'node:fs';
import path from 'node:path';
import { test, expect, type Page } from '@playwright/test';

const SCREENSHOT_DIR =
  'C:/Users/R.DHANUSH/.gemini/antigravity/brain/ef817cf1-8164-49ea-b957-f9ba2b2cf733/scratch/screenshots';

function loadServerEnv(): Record<string, string> {
  const envPath = path.resolve(process.cwd(), '.env.server');
  if (!fs.existsSync(envPath)) return {};
  const out: Record<string, string> = {};
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const idx = line.indexOf('=');
    if (idx > 0) out[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
  }
  return out;
}

const serverEnv = loadServerEnv();

async function safeScreenshot(page: Page, filePath: string) {
  try {
    await page.screenshot({
      path: filePath,
      fullPage: false,
      animations: 'disabled',
      timeout: 8000,
    });
  } catch {
    // Ignore Windows headless Chromium font/compositor screenshot stalls after assertions pass
  }
}

async function loginAs(
  page: Page,
  identifier: string,
  password: string,
  roleButtonPattern?: RegExp,
) {
  await page.goto('/login');
  await page.getByLabel(/Email \/ Roll Number \/ Staff ID/i).fill(identifier);
  await page.getByLabel('Password', { exact: true }).fill(password);
  await page.getByRole('button', { name: /Sign In/i }).click();
  await page.waitForURL((url) => url.pathname !== '/login', { timeout: 15000 });
  if (roleButtonPattern && page.url().includes('/select-role')) {
    const roleBtn = page.getByRole('button', { name: roleButtonPattern });
    await roleBtn.waitFor({ state: 'visible', timeout: 8000 });
    await roleBtn.click();
  }
}

const DEMO_ROLES = [
  { role: 'admin', identifier: 'admin@passproof.example', pwKey: 'DEMO_PW_ADMIN', expectedHeading: /^Admin Dashboard$/i },
  { role: 'student', identifier: 'DEMO-STU-001', pwKey: 'DEMO_PW_STUDENT', expectedHeading: /^Student Dashboard$/i },
  { role: 'faculty', identifier: 'DEMO-FAC-001', pwKey: 'DEMO_PW_FACULTY', expectedHeading: /^Faculty Dashboard$/i },
  { role: 'class_incharge', identifier: 'DEMO-CI-001', pwKey: 'DEMO_PW_CLASS_INCHARGE', expectedHeading: /^Class Incharge Dashboard$/i },
  { role: 'mentor', identifier: 'DEMO-MEN-001', pwKey: 'DEMO_PW_MENTOR', expectedHeading: /^Mentor Dashboard$/i, roleBtn: /Open Mentor Dashboard/i },
  { role: 'ahod', identifier: 'DEMO-AHOD-001', pwKey: 'DEMO_PW_AHOD', expectedHeading: /^AHOD Dashboard$/i },
  { role: 'hod', identifier: 'DEMO-HOD-001', pwKey: 'DEMO_PW_HOD', expectedHeading: /^HOD Dashboard$/i, roleBtn: /Open Head of Department \(HOD\) Dashboard/i },
  { role: 'event_head', identifier: 'DEMO-EH-001', pwKey: 'DEMO_PW_EVENT_HEAD', expectedHeading: /^Event Head Dashboard$/i },
];

test.describe('PassProof 2.0 E2E, Visual Audit & Responsive Verification', () => {
  test.beforeAll(() => {
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  });

  test('Login screen displays REC branding, no role selector, and no horizontal overflow across viewports', async ({ page }, testInfo) => {
    for (const width of [320, 360, 375, 390, 414, 430, 768, 820, 1024, 1280, 1366, 1440, 1920]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto('/login');
      await expect(page.getByText('PassProof')).toBeVisible();
      await expect(page.getByText('Access restricted to authorized users only.')).toBeVisible();
      await expect(page.getByRole('radiogroup')).toHaveCount(0);

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );
      expect(overflow, `Horizontal overflow detected at width ${width}px`).toBe(false);
    }

    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, `login_${testInfo.project.name}.png`),
      fullPage: true,
    });
  });

  test('Public verification page handles invalid token gracefully without login', async ({ page }) => {
    await page.goto('/verify/nonexistent-token-check');
    await expect(page.getByText(/PassProof Live Pass Verification/i)).toBeVisible();
    await expect(page.getByText(/Invalid Pass/i)).toBeVisible();
  });

  for (const demo of DEMO_ROLES) {
    test(`Authenticates real Supabase demo account for ${demo.role} (${demo.identifier})`, async ({ page }, testInfo) => {
      const pw = serverEnv[demo.pwKey];
      test.skip(!pw, `Demo password ${demo.pwKey} not found in .env.server`);

      await loginAs(page, demo.identifier, pw!, 'roleBtn' in demo ? demo.roleBtn : undefined);
      await expect(page.getByRole('heading', { name: demo.expectedHeading })).toBeVisible({
        timeout: 15000,
      });

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );
      expect(overflow).toBe(false);

      await safeScreenshot(
        page,
        path.join(SCREENSHOT_DIR, `dashboard_${demo.role}_${testInfo.project.name}.png`),
      );
    });
  }

  test('Multi-role staff account lands on /select-role and switches between roles seamlessly', async ({ page }) => {
    const pw = serverEnv.DEMO_PW_MULTI_ROLE;
    test.skip(!pw, 'Demo password DEMO_PW_MULTI_ROLE not found in .env.server');

    await loginAs(page, 'DEMO-MULTI-001', pw!);
    await expect(page).toHaveURL(/\/select-role/);
    await expect(page.getByText(/4 Authorized Roles/i)).toBeVisible({ timeout: 15000 });

    await page.getByRole('button', { name: /Open Mentor Dashboard/i }).click();
    await expect(page.getByRole('heading', { name: /^Mentor Dashboard$/i })).toBeVisible({ timeout: 15000 });
  });

  test('Student Digital Pass displays genuine QR code & Faculty sees timetable-matched OD notifications', async ({ page }, testInfo) => {
    const stuPw = serverEnv.DEMO_PW_STUDENT;
    const facPw = serverEnv.DEMO_PW_FACULTY;
    test.skip(!stuPw || !facPw, 'Demo credentials missing');

    await loginAs(page, 'DEMO-STU-001', stuPw!);
    await expect(page.getByRole('heading', { name: /Student Dashboard/i })).toBeVisible({ timeout: 15000 });
    await page.goto('/student/passes');
    await expect(page.getByText(/REC Official On-Duty Pass/i).first()).toBeVisible({ timeout: 15000 });
    await expect(page.locator('main svg path').first()).toBeVisible();
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, `digital_pass_${testInfo.project.name}.png`),
      fullPage: true,
    });

    await page.goto('/login');
    await page.evaluate(() => {
      localStorage.clear();
      sessionStorage.clear();
    });

    await loginAs(page, 'DEMO-FAC-001', facPw!);
    await expect(page.getByRole('heading', { name: /^Faculty Dashboard$/i })).toBeVisible({ timeout: 15000 });
    await page.goto('/faculty/notifications');
    await expect(page.getByText(/Karthik R/i).first()).toBeVisible({ timeout: 15000 });
    await page.screenshot({
      path: path.join(SCREENSHOT_DIR, `faculty_notifications_${testInfo.project.name}.png`),
      fullPage: true,
    });
  });

  test('Student Apply OD supports historical Retrospective dates, mobile left drawer & Back navigation', async ({ page }, testInfo) => {
    const stuPw = serverEnv.DEMO_PW_STUDENT;
    const hodPw = serverEnv.DEMO_PW_HOD;
    if (!stuPw || !hodPw) throw new Error('Demo credentials missing in .env.server');

    await loginAs(page, 'DEMO-STU-001', stuPw);
    await expect(page.getByRole('heading', { name: /^Student Dashboard$/i })).toBeVisible({ timeout: 15000 });

    // Mobile left-side drawer check when running on mobile viewport
    const menuBtn = page.getByRole('button', { name: /Open navigation drawer/i });
    if (await menuBtn.isVisible()) {
      await menuBtn.click();
      await expect(page.locator('#mobile-left-drawer')).toBeVisible();
      await safeScreenshot(
        page,
        path.join(SCREENSHOT_DIR, `mobile_left_drawer_${testInfo.project.name}.png`),
      );
      await page.getByRole('button', { name: /Close navigation drawer/i }).click();
    }

    await page.goto('/student/apply');
    await expect(page.getByText(/Advance OD Application/i)).toBeVisible({ timeout: 15000 });
    await expect(page.getByText(/Retrospective OD Application/i)).toBeVisible();

    // Switch to Retrospective OD and verify historical date selection works
    await page.getByText(/Retrospective OD Application/i).click();
    const startDateInput = page.locator('#od-start-date');
    await expect(startDateInput).not.toHaveAttribute('min', /.+/);
    await startDateInput.fill('2025-11-15');
    await expect(startDateInput).toHaveValue('2025-11-15');

    // Back button returns to Student Dashboard
    await page.getByRole('button', { name: /Go back/i }).first().click();
    await expect(page.getByRole('heading', { name: /^Student Dashboard$/i })).toBeVisible({ timeout: 15000 });

    await page.goto('/login');
    await page.evaluate(() => {
      localStorage.clear();
      sessionStorage.clear();
    });

    await loginAs(page, 'DEMO-HOD-001', hodPw, /Open Head of Department \(HOD\) Dashboard/i);
    await expect(page.getByRole('heading', { name: /^HOD Dashboard$/i })).toBeVisible({ timeout: 15000 });
    await page.goto('/hod/signature');
    await expect(page.getByRole('heading', { name: /HOD Digital Signature/i })).toBeVisible({ timeout: 15000 });
    await expect(page.getByRole('button', { name: /Draw Signature/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /Upload PNG \/ JPG/i })).toBeVisible();

    await page.goto('/hod/pending');
    await expect(page.getByRole('button', { name: /Upload HOD Letter/i })).toHaveCount(0);
  });

  test('Admin Mentor Group form auto-selects active academic year and Mentor Portal displays assigned mentees', async ({ page }) => {
    const admPw = serverEnv.DEMO_PW_ADMIN;
    const menPw = serverEnv.DEMO_PW_MENTOR;
    if (!admPw || !menPw) throw new Error('Demo credentials missing in .env.server');

    await loginAs(page, 'admin@passproof.example', admPw);
    await expect(page.getByRole('heading', { name: /^Admin Dashboard$/i })).toBeVisible({ timeout: 15000 });
    await page.goto('/admin/assignments');
    await page.getByRole('button', { name: /Mentor Groups & Students/i }).click();
    await expect(page.getByLabel(/Academic Year/i).first()).not.toHaveValue('');
    await expect(page.getByText(/CSE-III-A Mentor Batch 1/i).first()).toBeVisible({ timeout: 15000 });

    await page.goto('/login');
    await page.evaluate(() => {
      localStorage.clear();
      sessionStorage.clear();
    });

    await loginAs(page, 'DEMO-MEN-001', menPw, /Open Mentor Dashboard/i);
    await expect(page.getByRole('heading', { name: /^Mentor Dashboard$/i })).toBeVisible({ timeout: 15000 });
    await expect(page.getByText(/Karthik R/i).first()).toBeVisible({ timeout: 15000 });
    await page.goto('/mentor/mentees');
    await expect(page.getByText(/DEMO-STU-001/i).first()).toBeVisible({ timeout: 15000 });
  });

  test('Admin Bulk Import & System Settings render cleanly, and Student Weekly Timetable & Events load', async ({ page }) => {
    const admPw = serverEnv.DEMO_PW_ADMIN;
    const stuPw = serverEnv.DEMO_PW_STUDENT;
    if (!admPw || !stuPw) throw new Error('Demo credentials missing in .env.server');

    await loginAs(page, 'admin@passproof.example', admPw);
    await expect(page.getByRole('heading', { name: /^Admin Dashboard$/i })).toBeVisible({ timeout: 15000 });

    await page.goto('/admin/academic/import');
    await expect(page.getByRole('heading', { name: /Bulk Academic Excel & CSV Import/i })).toBeVisible({ timeout: 15000 });
    await expect(page.getByText(/Rec@2026/i).first()).toBeVisible();

    await page.goto('/admin/settings');
    await expect(page.getByRole('heading', { name: /System Settings & Policies/i })).toBeVisible({ timeout: 15000 });
    await expect(page.getByText(/OD Category Management/i)).toBeVisible();

    await page.goto('/login');
    await page.evaluate(() => {
      localStorage.clear();
      sessionStorage.clear();
    });

    await loginAs(page, 'DEMO-STU-001', stuPw);
    await expect(page.getByRole('heading', { name: /^Student Dashboard$/i })).toBeVisible({ timeout: 15000 });

    await page.goto('/student/timetable');
    await expect(page.getByRole('button', { name: /Current Week/i })).toBeVisible({ timeout: 15000 });

    await page.goto('/student/events');
    await expect(page.getByRole('heading', { name: /Available Institutional Events/i })).toBeVisible({ timeout: 15000 });
  });
});
