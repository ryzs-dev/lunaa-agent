-- Answers from the public self-test at survey.lunaawomencare.com. A row is
-- saved when the person presses the WhatsApp button, whether or not they then
-- send the message. One row per survey visit (session_id); pressing again
-- updates it.
create table if not exists public.survey_responses (
  id uuid primary key default gen_random_uuid(),
  session_id text not null unique,
  survey text not null default 'leucorrhea',
  name text not null,
  phone text not null,
  phone_number text,
  customer_id uuid references public.customers(id) on delete set null,
  result_type text,
  level text,
  recommended text[] not null default '{}',
  answers jsonb not null default '[]',
  source jsonb not null default '{}',
  pressed_count int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists survey_responses_created_at_idx on public.survey_responses (created_at desc);
create index if not exists survey_responses_phone_number_idx on public.survey_responses (phone_number);

grant select, insert, update, delete on public.survey_responses to service_role;

notify pgrst, 'reload schema';
