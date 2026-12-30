-- Which Page or number an order came in on (the Converra channel id). Null for orders typed on the
-- WhatsApp order line, in the CRM, or synced from a marketplace or the website.
alter table public.orders add column if not exists source_page text;
create index if not exists orders_source_page_idx on public.orders (source_page, created_at desc) where source_page is not null;

notify pgrst, 'reload schema';
