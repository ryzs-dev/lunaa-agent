-- Did the tracking message really arrive? Converra's id of the message, where it went, and why it failed.
alter table public.order_tracking
  add column if not exists message_id text,
  add column if not exists message_channel text,
  add column if not exists message_error text;
notify pgrst, 'reload schema';
