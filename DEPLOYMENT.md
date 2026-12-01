# PassProof 2.0 — Deployment & Supabase Configuration Guide

## 1. Environment Variables
### Frontend (Vercel / `.env.local` — safe for browser)
- `VITE_SUPABASE_URL`: Your Supabase project URL (`https://<ref>.supabase.co`)
- `VITE_SUPABASE_PUBLISHABLE_KEY`: Your Supabase anon/publishable key
- `VITE_APP_URL`: Production canonical URL (e.g., `https://passproof.rajalakshmi.edu.in`) used inside QR verification URLs
- `VITE_VAPID_PUBLIC_KEY`: Optional VAPID public key for Web Push

### Server-Only Secrets (NEVER prefix with `VITE_`)
Configure via Supabase Dashboard -> Edge Functions -> Secrets (or `npx supabase secrets set`):
- `SUPABASE_SERVICE_ROLE_KEY`
- `VAPID_PRIVATE_KEY`
- `VAPID_SUBJECT` (e.g., `mailto:passproof-admin@rajalakshmi.edu.in`)

## 2. Database Migrations
All 21 migrations (`0001`–`0021`) are located in `supabase/migrations/`.
```bash
npx supabase link --project-ref <PROJECT_REF>
npx supabase db push
```

## 3. Edge Functions Deployment
Requires a Supabase Personal Access Token (`npx supabase login` or `SUPABASE_ACCESS_TOKEN`):
```bash
npx supabase functions deploy auth-resolve-login --no-verify-jwt
npx supabase functions deploy verify-pass --no-verify-jwt
npx supabase functions deploy admin-create-user
npx supabase functions deploy admin-bulk-import
npx supabase functions deploy reconcile-notifications
npx supabase functions deploy send-web-push
```

## 4. Vercel Deployment
`vercel.json` is pre-configured with:
- SPA rewrites (`/(.*) -> /index.html`) so `/student/dashboard`, `/faculty/dashboard`, `/hod/dashboard`, `/class-admin/dashboard`, and `/verify/:token` never return 404 on refresh.
- Security headers (`X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, `Content-Security-Policy`).
- Service worker (`/sw.js`) `Cache-Control: public, max-age=0, must-revalidate` and `/manifest.webmanifest`.
