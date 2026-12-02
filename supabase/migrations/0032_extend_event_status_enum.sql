-- Migration 0032: Extend event_status enum for full event publishing, registration, submission & revocation lifecycle

alter type public.event_status add value if not exists 'published';
alter type public.event_status add value if not exists 'registration_open';
alter type public.event_status add value if not exists 'registration_closed';
alter type public.event_status add value if not exists 'pending_hod';
alter type public.event_status add value if not exists 'submission_revoked';
alter type public.event_status add value if not exists 'partially_approved';
alter type public.event_status add value if not exists 'hod_approved';
alter type public.event_status add value if not exists 'passes_issued';
