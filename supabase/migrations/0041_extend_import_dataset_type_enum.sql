-- Extend import_dataset_type enum to support all 12 Bulk Academic Import datasets.
alter type public.import_dataset_type add value if not exists 'class_incharge_assignment';
alter type public.import_dataset_type add value if not exists 'mentor_mentee_assignment';
alter type public.import_dataset_type add value if not exists 'ahod_assignment';
alter type public.import_dataset_type add value if not exists 'hod_assignment';
alter type public.import_dataset_type add value if not exists 'event_head_assignment';
