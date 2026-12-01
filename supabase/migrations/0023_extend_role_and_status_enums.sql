-- Migration 0023: Extend app_role and od_status enums for 8-role architecture and dual workflows

alter type public.app_role add value if not exists 'class_incharge';
alter type public.app_role add value if not exists 'mentor';
alter type public.app_role add value if not exists 'ahod';

alter type public.od_status add value if not exists 'pending_class_incharge';
alter type public.od_status add value if not exists 'pending_mentor';
alter type public.od_status add value if not exists 'pending_event_head';
alter type public.od_status add value if not exists 'pending_ahod';
alter type public.od_status add value if not exists 'pending_hod';
