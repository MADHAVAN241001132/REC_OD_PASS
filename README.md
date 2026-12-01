# REC_OD_PASS — PassProof 2.0 (Smart On-Duty Pass Management System)

**Institution:** Rajalakshmi Engineering College (REC), Thandalam, Chennai  
**Stack:** React 18, TypeScript (strict), Vite, Tailwind CSS, shadcn/ui, Lucide React, React Router, TanStack Query, React Hook Form, Zod, Supabase (PostgreSQL, Auth, RLS, Private Storage, Realtime, Edge Functions), `qrcode.react`, `html5-qrcode`, Recharts, ExcelJS, jsPDF, `vite-plugin-pwa` (Workbox), Vitest, React Testing Library, Playwright.

---

## Quick Start (Local Development)

### Prerequisites
- Node.js >= 20 (tested on Node v24.13.0)
- npm >= 10 (tested on npm 11.6.2)

### 1. Install Dependencies
```bash
cd c:\Users\R.DHANUSH\OneDrive\Desktop\REC_OD_PASS
npm install
```

### 2. Configure Environment
Copy `.env.example` to `.env.local` and supply your Supabase project URL and publishable/anon key:
```bash
cp .env.example .env.local
```

### 3. Apply Database Migrations & Seed Demo Data (Development Only)
```bash
npx supabase db push --remote="postgresql://postgres.<ref>:<password>@<host>:5432/postgres"
# Set SUPABASE_SERVICE_ROLE_KEY in .env.server, then:
node scripts/seed-demo-data.mjs
```

### 4. Start Local Development Server
```bash
npm run dev
# Opens at http://localhost:5173
```

### Mobile Testing on Same Wi-Fi Network
```bash
npm run dev -- --host 0.0.0.0
```
> **Note:** Ordinary HTTP LAN access (`http://<local-ip>:5173`) supports responsive layout testing, while **HTTPS** (such as a Vercel preview or tunnel) is required on mobile devices for service worker registration, PWA installation, Web Push, and camera QR scanning.

---

## Automated Verification Commands
```bash
npm run lint        # ESLint check
npm run typecheck   # Strict TypeScript check
npm run test        # Vitest unit & React Testing Library component tests
npm run build       # Production Vite + PWA build
npm run preview     # Local production preview on port 4173
npm run test:e2e    # Playwright desktop & mobile E2E suite
```

## Documentation Index
- [PROJECT_PLAN.md](./PROJECT_PLAN.md)
- [REQUIREMENTS_MATRIX.md](./REQUIREMENTS_MATRIX.md)
- [ARCHITECTURE.md](./ARCHITECTURE.md)
- [DATABASE_SCHEMA.md](./DATABASE_SCHEMA.md)
- [SECURITY.md](./SECURITY.md)
- [DEPLOYMENT.md](./DEPLOYMENT.md)
- [STITCH_UI_AUDIT.md](./STITCH_UI_AUDIT.md)
- [TEST_REPORT.md](./TEST_REPORT.md)
- [FINAL_COMPLETION_REPORT.md](./FINAL_COMPLETION_REPORT.md)
