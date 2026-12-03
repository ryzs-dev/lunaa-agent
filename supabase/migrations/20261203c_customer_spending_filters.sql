-- Spending list: search, sort, and spend + order filters together.

drop function if exists public.get_customer_spending_list(date, numeric, numeric, int, int, int, int);

create function public.get_customer_spending_list(
  since date default null,
  min_spent numeric default 0,
  max_spent numeric default null,
  min_orders int default 1,
  max_orders int default null,
  search text default null,
  sort_by text default 'spent',
  sort_dir text default 'desc',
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
    select s.*, c.name, c.phone_number
    from spend s
    join customers c on c.id = s.customer_id
    where s.spent >= coalesce(min_spent, 0) and (max_spent is null or s.spent < max_spent)
      and s.orders >= coalesce(min_orders, 1) and (max_orders is null or s.orders < max_orders)
      and (
        coalesce(trim(search), '') = ''
        or c.name ilike '%' || trim(search) || '%'
        or (regexp_replace(search, '\D', '', 'g') <> '' and c.phone_number like '%' || regexp_replace(search, '\D', '', 'g') || '%')
      )
  )
  select json_build_object(
    'total', (select count(*) from picked),
    'customers', coalesce((
      select json_agg(row_to_json(x))
      from (
        select p.customer_id as id, p.name, p.phone_number, p.orders, p.spent, p.last_order
        from picked p
        order by
          case when sort_dir = 'asc' then
            case sort_by when 'orders' then p.orders::numeric
                         when 'last_order' then extract(epoch from p.last_order)
                         else p.spent end
          end asc nulls last,
          case when sort_dir <> 'asc' then
            case sort_by when 'orders' then p.orders::numeric
                         when 'last_order' then extract(epoch from p.last_order)
                         else p.spent end
          end desc nulls last,
          p.spent desc, p.customer_id
        offset greatest(skip, 0)
        limit least(greatest(take, 1), 200)
      ) x
    ), '[]'::json)
  );
$$;

notify pgrst, 'reload schema';
