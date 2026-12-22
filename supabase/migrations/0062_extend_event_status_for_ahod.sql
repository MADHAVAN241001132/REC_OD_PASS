-- Extend event_status enum for Event Head -> AHOD -> HOD group OD workflow
alter type public.event_status add value if not exists 'pending_ahod';
alter type public.event_status add value if not exists 'cancelled';
