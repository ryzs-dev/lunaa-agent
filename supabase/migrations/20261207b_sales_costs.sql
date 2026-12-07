-- Costs staff type in themselves for a month of the sales report: ads on Shopee, Lazada and
-- TikTok, and what a group buy cost (the influencer's fee). Meta ad spend is read from Meta and
-- is not kept here. A kind with no row has not been entered.

create table if not exists public.sales_costs (
  month date not null,
  kind text not null check (kind in ('shopee_ads', 'lazada_ads', 'tiktok_ads', 'group_buy')),
  amount numeric not null check (amount >= 0),
  updated_at timestamptz not null default now(),
  primary key (month, kind)
);

grant select, insert, update, delete on public.sales_costs to service_role;

notify pgrst, 'reload schema';
