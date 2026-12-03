-- Spending page: also group customers by how many orders they have placed.

create or replace function public.get_customer_spending(since date default null)
returns json
language sql
stable
as $$
  with spend as (
    select o.customer_id, sum(o.total_amount) as spent, count(*) as orders
    from orders o
    where o.deleted_at is null
      and o.customer_id is not null
      and not coalesce(o.is_distributor, false)
      and (since is null or o.sales_day >= since)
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

drop function if exists public.get_customer_spending_list(date, numeric, numeric, int, int);

create function public.get_customer_spending_list(
  since date default null,
  min_spent numeric default 0,
  max_spent numeric default null,
  min_orders int default 1,
  max_orders int default null,
  skip int default 0,
  take int default 50
)
returns json
language sql
stable
as $$
  with spend as (
    select o.customer_id, sum(o.total_amount) as spent, count(*) as orders,
           max(o.sales_day) as last_order
    from orders o
    where o.deleted_at is null
      and o.customer_id is not null
      and not coalesce(o.is_distributor, false)
      and (since is null or o.sales_day >= since)
    group by o.customer_id
    having sum(o.total_amount) > 0
  ),
  picked as (
    select s.* from spend s
    where s.spent >= coalesce(min_spent, 0) and (max_spent is null or s.spent < max_spent)
      and s.orders >= coalesce(min_orders, 1) and (max_orders is null or s.orders < max_orders)
  )
  select json_build_object(
    'total', (select count(*) from picked),
    'customers', coalesce((
      select json_agg(row_to_json(x))
      from (
        select c.id, c.name, c.phone_number, p.orders, p.spent, p.last_order
        from picked p
        join customers c on c.id = p.customer_id
        order by p.spent desc, c.id
        offset greatest(skip, 0)
        limit least(greatest(take, 1), 200)
      ) x
    ), '[]'::json)
  );
$$;

notify pgrst, 'reload schema';
