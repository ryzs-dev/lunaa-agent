-- Customer groups now sit on the Customers page; count them from the customer totals.

create or replace function public.get_customer_spending(since date default null)
returns json
language sql
stable
as $$
  -- All time reads the totals kept on each customer, the same numbers the
  -- Customers table filters on, so a group's count matches the filtered list.
  with spend as (
    select c.id as customer_id, c.total_amount_spent as spent, c.total_purchase_count as orders
    from customers c
    where since is null and c.total_amount_spent > 0
    union all
    select o.customer_id, sum(o.total_amount), count(*)
    from orders o
    where since is not null
      and o.deleted_at is null
      and o.customer_id is not null
      and not coalesce(o.is_distributor, false)
      and o.sales_day >= since
    group by o.customer_id
    having sum(o.total_amount) > 0
  ),
  edges(lo, hi) as (
    values (0, 200), (200, 400), (400, 600), (600, 1000), (1000, 1500), (1500, 2000), (2000, null)
  ),
  bands as (
    select e.lo, e.hi, count(s.customer_id) as customers, coalesce(sum(s.spent), 0) as spent
    from edges e
    left join spend s on s.spent >= e.lo and (e.hi is null or s.spent < e.hi)
    group by e.lo, e.hi
  ),
  order_edges(lo, hi) as (
    values (1, 2), (2, 3), (3, 4), (4, 5), (5, 6), (6, 10), (10, null)
  ),
  order_bands as (
    select e.lo, e.hi, count(s.customer_id) as customers, coalesce(sum(s.spent), 0) as spent
    from order_edges e
    left join spend s on s.orders >= e.lo and (e.hi is null or s.orders < e.hi)
    group by e.lo, e.hi
  )
  select json_build_object(
    'customers', (select count(*) from spend),
    'spent', (select coalesce(sum(spent), 0) from spend),
    'orders', (select coalesce(sum(orders), 0) from spend),
    'repeat_customers', (select count(*) from spend where orders > 1),
    'median', (select percentile_cont(0.5) within group (order by spent) from spend),
    'top10', (select percentile_cont(0.9) within group (order by spent) from spend),
    'top1', (select percentile_cont(0.99) within group (order by spent) from spend),
    'bands', (select json_agg(json_build_object('min', lo, 'max', hi, 'customers', customers, 'spent', spent) order by lo) from bands),
    'order_bands', (select json_agg(json_build_object('min', lo, 'max', hi, 'customers', customers, 'spent', spent) order by lo) from order_bands)
  );
$$;

notify pgrst, 'reload schema';
