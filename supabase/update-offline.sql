-- Offline selling. Run ONCE in Supabase > SQL Editor, AFTER schema.sql.
alter table public.sales add column if not exists offline boolean not null default false;

create table public.price_history (
  product_id bigint not null references public.products(id) on delete cascade,
  old_price numeric(12,2) not null,
  changed_at timestamptz not null default now()
);
alter table public.price_history enable row level security;
revoke all on public.price_history from anon, authenticated;
create function public.keep_old_price() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.price <> old.price then insert into price_history(product_id, old_price) values (old.id, old.price); end if;
  return new;
end $$;
create trigger product_price_change after update of price on public.products for each row execute function public.keep_old_price();

drop function public.make_sale(uuid, jsonb, text, numeric, numeric, bigint, boolean);
create function public.make_sale(p_id uuid, p_items jsonb, p_method text, p_tendered numeric,
  p_discount numeric default 0, p_customer bigint default null, p_rx boolean default false, p_sold_at timestamptz default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  it record; pr products; b record; item_id bigint; need int; take int;
  sub numeric := 0; tot numeric; paid_now numeric; sold timestamptz; sold_day date; unit_price numeric;
begin
  if not is_active() then raise exception 'Your account is not active'; end if;
  perform pg_advisory_xact_lock(hashtext(p_id::text));
  if exists(select 1 from sales where id = p_id) then return receipt(p_id); end if;  -- safe to retry
  if p_items is null or jsonb_array_length(p_items) = 0 then raise exception 'The cart is empty'; end if;
  p_discount := round(coalesce(p_discount,0), 2);
  p_tendered := round(coalesce(p_tendered,0), 2);
  if p_discount < 0 or p_tendered < 0 then raise exception 'Amounts cannot be negative'; end if;
  if p_discount > 0 and not is_owner() and not (select allow_staff_discount from settings) then
    raise exception 'Only the owner can give a discount';
  end if;
  -- An offline sale keeps the time it happened (never in the future, at most 14 days back).
  sold := greatest(least(coalesce(p_sold_at, now()), now()), now() - interval '14 days');
  select (sold at time zone timezone)::date into sold_day from settings;
  insert into sales(id, sold_at, offline, sold_by, subtotal, total, paid, tendered, method, customer_id, rx_confirmed)
  values (p_id, sold, p_sold_at is not null, auth.uid(), 0, 0, 0, p_tendered, p_method, p_customer, p_rx);
  for it in select (x->>'product_id')::bigint pid, sum((x->>'qty')::int)::int qty
            from jsonb_array_elements(p_items) x group by 1 order by 1 loop
    select * into pr from products where id = it.pid and (active or p_sold_at is not null);
    if pr.id is null then raise exception 'A product in the cart is no longer on sale'; end if;
    if it.qty is null or it.qty <= 0 then raise exception 'Bad quantity for %', pr.name; end if;
    if pr.prescription_only and not p_rx then raise exception '% needs a prescription', pr.name; end if;
    -- the price that applied when the sale happened, taken from the database, not from the device
    unit_price := coalesce((select h.old_price from price_history h where h.product_id = pr.id and h.changed_at > sold order by h.changed_at limit 1), pr.price);
    insert into sale_items(sale_id, product_id, name, qty, price) values (p_id, pr.id, pr.name, it.qty, unit_price) returning id into item_id;
    need := it.qty;
    for b in select * from batches where product_id = pr.id and qty > 0 and (expiry is null or expiry > sold_day)
             order by expiry nulls last, id for update loop
      take := least(need, b.qty);
      update batches set qty = qty - take where id = b.id;
      insert into sale_batches values (item_id, b.id, take, b.cost);
      need := need - take;
      exit when need = 0;
    end loop;
    if need > 0 then raise exception 'Not enough stock of %', pr.name; end if;
    sub := sub + unit_price * it.qty;
  end loop;
  if p_discount > sub then raise exception 'Discount is bigger than the sale'; end if;
  tot := sub - p_discount;
  if p_method = 'credit' then
    if p_customer is null then raise exception 'Choose a customer for a credit sale'; end if;
    if p_tendered >= tot then raise exception 'Fully paid: choose cash, MoMo or card'; end if;
    paid_now := p_tendered;
    update customers set balance = balance + (tot - paid_now) where id = p_customer;
  else
    if p_tendered < tot then raise exception 'Amount received is less than the total'; end if;
    paid_now := tot;
  end if;
  update receipt_counter set last = last + 1 where true returning last into item_id;
  update sales set receipt_no = item_id, subtotal = sub, discount = p_discount, total = tot, paid = paid_now where id = p_id;
  return receipt(p_id);
end $$;

revoke execute on function public.make_sale(uuid, jsonb, text, numeric, numeric, bigint, boolean, timestamptz), public.keep_old_price() from public, anon;
grant execute on function public.make_sale(uuid, jsonb, text, numeric, numeric, bigint, boolean, timestamptz) to authenticated;
