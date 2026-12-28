-- PharmaTill database. Paste ALL of this into Supabase > SQL Editor > Run (once per shop).

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text, full_name text,
  role text not null default 'staff' check (role in ('owner','staff')),
  active boolean not null default false
);
create table public.settings (
  id int primary key default 1 check (id = 1),
  shop_name text not null default 'My Pharmacy',
  address text default '', phone text default '',
  receipt_footer text default 'Thank you. Get well soon!',
  currency text not null default 'GH₵',
  timezone text not null default 'Africa/Accra',
  expiry_warn_days int not null default 90 check (expiry_warn_days >= 0),
  allow_staff_discount boolean not null default false
);
insert into public.settings default values;
create table public.products (
  id bigint generated always as identity primary key,
  name text not null check (btrim(name) <> ''),
  generic_name text default '', category text default '', unit text not null default 'pack',
  barcode text unique,
  price numeric(12,2) not null check (price >= 0),
  reorder_level int not null default 10 check (reorder_level >= 0),
  prescription_only boolean not null default false,
  active boolean not null default true
);
create table public.batches (
  id bigint generated always as identity primary key,
  product_id bigint not null references public.products(id),
  batch_no text default '', expiry date,
  qty int not null check (qty >= 0),
  cost numeric(12,2) not null default 0 check (cost >= 0),
  supplier text default '',
  received_at timestamptz not null default now(),
  received_by uuid default auth.uid()
);
create index on public.batches (product_id);
create table public.customers (
  id bigint generated always as identity primary key,
  name text not null check (btrim(name) <> ''),
  phone text default '',
  balance numeric(12,2) not null default 0
);
create table public.sales (
  id uuid primary key,
  receipt_no bigint unique,
  sold_by uuid not null, sold_at timestamptz not null default now(),
  subtotal numeric(12,2) not null, discount numeric(12,2) not null default 0,
  total numeric(12,2) not null, paid numeric(12,2) not null, tendered numeric(12,2) not null,
  method text not null check (method in ('cash','momo','card','credit')),
  customer_id bigint references public.customers(id),
  rx_confirmed boolean not null default false,
  voided_at timestamptz, voided_by uuid, void_reason text
);
create index on public.sales (sold_at);
-- Receipt numbers with no gaps: a rejected sale does not use up a number.
create table public.receipt_counter (last bigint not null);
insert into public.receipt_counter values (0);
alter table public.receipt_counter enable row level security;
revoke all on public.receipt_counter from anon, authenticated;
create table public.sale_items (
  id bigint generated always as identity primary key,
  sale_id uuid not null references public.sales(id),
  product_id bigint not null references public.products(id),
  name text not null, qty int not null check (qty > 0), price numeric(12,2) not null
);
create index on public.sale_items (sale_id);
create table public.sale_batches (
  sale_item_id bigint not null references public.sale_items(id),
  batch_id bigint not null references public.batches(id),
  qty int not null, cost numeric(12,2) not null
);
create table public.debt_payments (
  id bigint generated always as identity primary key,
  customer_id bigint not null references public.customers(id),
  amount numeric(12,2) not null check (amount > 0),
  method text not null check (method in ('cash','momo','card')),
  received_by uuid not null default auth.uid(), paid_at timestamptz not null default now()
);
create table public.expenses (
  id bigint generated always as identity primary key,
  spent_on date not null default current_date,
  description text not null, amount numeric(12,2) not null check (amount > 0)
);
create table public.stock_adjustments (
  id bigint generated always as identity primary key,
  batch_id bigint not null references public.batches(id),
  change int not null, reason text not null,
  made_by uuid not null default auth.uid(), made_at timestamptz not null default now()
);

-- Who is asking?
create function public.is_active() returns boolean language sql stable security definer set search_path = public as
$$ select exists(select 1 from profiles where id = auth.uid() and active) $$;
create function public.is_owner() returns boolean language sql stable security definer set search_path = public as
$$ select exists(select 1 from profiles where id = auth.uid() and active and role = 'owner') $$;
create function public.shop_today() returns date language sql stable security definer set search_path = public as
$$ select (now() at time zone timezone)::date from settings $$;

-- The first user ever created becomes the owner. Others wait for the owner to activate them.
create function public.handle_new_user() returns trigger language plpgsql security definer set search_path = public as $$
declare is_first boolean;
begin
  perform pg_advisory_xact_lock(7001);
  is_first := not exists(select 1 from profiles);
  insert into profiles(id, email, full_name, role, active)
  values (new.id, new.email, split_part(new.email,'@',1), case when is_first then 'owner' else 'staff' end, is_first);
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();
insert into public.profiles(id, email, full_name, role, active)
select id, email, split_part(email,'@',1),
       case when row_number() over (order by created_at) = 1 then 'owner' else 'staff' end,
       row_number() over (order by created_at) = 1
from auth.users;

-- Security: lock every table, then open only what is needed.
do $$ declare t text; begin
  foreach t in array array['profiles','settings','products','batches','customers','sales','sale_items','sale_batches','debt_payments','expenses','stock_adjustments'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;
grant select on public.settings to anon;
grant update on public.settings to authenticated;
grant insert, update on public.products to authenticated;
grant insert (name, phone), update (name, phone) on public.customers to authenticated;
grant insert, delete on public.expenses to authenticated;

create policy p_read on public.profiles for select using (id = auth.uid() or public.is_owner());
create policy s_read on public.settings for select using (true);
create policy s_edit on public.settings for update using (public.is_owner()) with check (public.is_owner());
create policy pr_read on public.products for select using (public.is_active());
create policy pr_add on public.products for insert with check (public.is_owner());
create policy pr_edit on public.products for update using (public.is_owner()) with check (public.is_owner());
create policy b_read on public.batches for select using (public.is_owner());
create policy c_read on public.customers for select using (public.is_active());
create policy c_add on public.customers for insert with check (public.is_active());
create policy c_edit on public.customers for update using (public.is_owner()) with check (public.is_owner());
create policy sa_read on public.sales for select using (public.is_owner() or (public.is_active() and sold_by = auth.uid()));
create policy si_read on public.sale_items for select using (exists(select 1 from public.sales s where s.id = sale_id));
create policy sb_read on public.sale_batches for select using (public.is_owner());
create policy d_read on public.debt_payments for select using (public.is_owner());
create policy e_all on public.expenses for all using (public.is_owner()) with check (public.is_owner());
create policy a_read on public.stock_adjustments for select using (public.is_owner());

-- Stock totals for everyone at the till (no cost prices).
create function public.stock_list() returns table(
  id bigint, name text, generic_name text, category text, unit text, barcode text, price numeric,
  reorder_level int, prescription_only boolean, active boolean, stock bigint, expired bigint, next_expiry date)
language sql stable security definer set search_path = public as $$
  select p.id, p.name, p.generic_name, p.category, p.unit, p.barcode, p.price, p.reorder_level, p.prescription_only, p.active,
    coalesce(sum(b.qty) filter (where b.expiry is null or b.expiry > shop_today()), 0),
    coalesce(sum(b.qty) filter (where b.expiry <= shop_today()), 0),
    min(b.expiry) filter (where b.qty > 0 and b.expiry > shop_today())
  from products p left join batches b on b.product_id = p.id
  where is_active()
  group by p.id order by p.name
$$;

create function public.receive_stock(p_product bigint, p_qty int, p_cost numeric, p_expiry date, p_batch text default '', p_supplier text default '')
returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_owner() then raise exception 'Only the owner can receive stock'; end if;
  if p_qty is null or p_qty <= 0 then raise exception 'Quantity must be more than zero'; end if;
  insert into batches(product_id, qty, cost, expiry, batch_no, supplier)
  values (p_product, p_qty, coalesce(p_cost,0), p_expiry, p_batch, p_supplier);
end $$;

create function public.adjust_stock(p_batch bigint, p_change int, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_owner() then raise exception 'Only the owner can adjust stock'; end if;
  if coalesce(btrim(p_reason),'') = '' then raise exception 'Give a reason'; end if;
  update batches set qty = qty + p_change where id = p_batch and qty + p_change >= 0;
  if not found then raise exception 'That would make stock negative'; end if;
  insert into stock_adjustments(batch_id, change, reason) values (p_batch, p_change, p_reason);
end $$;

create function public.receipt(p_sale uuid) returns jsonb language sql stable security definer set search_path = public as $$
  select to_jsonb(s) || jsonb_build_object(
    'items', (select jsonb_agg(jsonb_build_object('name', i.name, 'qty', i.qty, 'price', i.price) order by i.id) from sale_items i where i.sale_id = s.id),
    'cashier', (select full_name from profiles where id = s.sold_by),
    'customer', (select name from customers where id = s.customer_id))
  from sales s where s.id = p_sale and (is_owner() or (is_active() and s.sold_by = auth.uid()))
$$;

-- One sale = one transaction. Prices come from the database, stock is taken earliest-expiry first.
create function public.make_sale(p_id uuid, p_items jsonb, p_method text, p_tendered numeric,
  p_discount numeric default 0, p_customer bigint default null, p_rx boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  it record; pr products; b record; item_id bigint; need int; take int;
  sub numeric := 0; tot numeric; paid_now numeric;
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
  insert into sales(id, sold_by, subtotal, total, paid, tendered, method, customer_id, rx_confirmed)
  values (p_id, auth.uid(), 0, 0, 0, p_tendered, p_method, p_customer, p_rx);
  for it in select (x->>'product_id')::bigint pid, sum((x->>'qty')::int)::int qty
            from jsonb_array_elements(p_items) x group by 1 order by 1 loop
    select * into pr from products where id = it.pid and active;
    if pr.id is null then raise exception 'A product in the cart is no longer on sale'; end if;
    if it.qty is null or it.qty <= 0 then raise exception 'Bad quantity for %', pr.name; end if;
    if pr.prescription_only and not p_rx then raise exception '% needs a prescription', pr.name; end if;
    insert into sale_items(sale_id, product_id, name, qty, price) values (p_id, pr.id, pr.name, it.qty, pr.price) returning id into item_id;
    need := it.qty;
    for b in select * from batches where product_id = pr.id and qty > 0 and (expiry is null or expiry > shop_today())
             order by expiry nulls last, id for update loop
      take := least(need, b.qty);
      update batches set qty = qty - take where id = b.id;
      insert into sale_batches values (item_id, b.id, take, b.cost);
      need := need - take;
      exit when need = 0;
    end loop;
    if need > 0 then raise exception 'Not enough stock of %', pr.name; end if;
    sub := sub + pr.price * it.qty;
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

create function public.void_sale(p_sale uuid, p_reason text) returns void language plpgsql security definer set search_path = public as $$
declare s sales; r record;
begin
  if not is_owner() then raise exception 'Only the owner can cancel a sale'; end if;
  if coalesce(btrim(p_reason),'') = '' then raise exception 'Give a reason'; end if;
  select * into s from sales where id = p_sale for update;
  if s.id is null or s.voided_at is not null then raise exception 'Sale not found or already cancelled'; end if;
  for r in select sb.batch_id, sb.qty from sale_batches sb join sale_items i on i.id = sb.sale_item_id where i.sale_id = p_sale loop
    update batches set qty = qty + r.qty where id = r.batch_id;
  end loop;
  if s.method = 'credit' then update customers set balance = balance - (s.total - s.paid) where id = s.customer_id; end if;
  update sales set voided_at = now(), voided_by = auth.uid(), void_reason = p_reason where id = p_sale;
end $$;

create function public.pay_debt(p_customer bigint, p_amount numeric, p_method text) returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_active() then raise exception 'Your account is not active'; end if;
  p_amount := round(p_amount, 2);
  update customers set balance = balance - p_amount where id = p_customer and p_amount > 0 and balance >= p_amount;
  if not found then raise exception 'Amount must be above zero and not more than the debt'; end if;
  insert into debt_payments(customer_id, amount, method) values (p_customer, p_amount, p_method);
end $$;

create function public.report(p_from date, p_to date) returns jsonb language plpgsql stable security definer set search_path = public as $$
declare tz text; res jsonb;
begin
  if not is_owner() then raise exception 'Owner only'; end if;
  select timezone into tz from settings;
  with s as (select *, (sold_at at time zone tz)::date d from sales
             where voided_at is null and (sold_at at time zone tz)::date between p_from and p_to),
  i as (select i.* from sale_items i join s on s.id = i.sale_id),
  money as (
    select method, paid amt from s where method <> 'credit'
    union all select 'cash', paid from s where method = 'credit'
    union all select method, amount from debt_payments where (paid_at at time zone tz)::date between p_from and p_to)
  select jsonb_build_object(
    'count', (select count(*) from s),
    'sales', (select coalesce(sum(total),0) from s),
    'cost', (select coalesce(sum(sb.qty*sb.cost),0) from sale_batches sb join i on i.id = sb.sale_item_id),
    'expenses', (select coalesce(sum(amount),0) from expenses where spent_on between p_from and p_to),
    'new_credit', (select coalesce(sum(total-paid),0) from s where method = 'credit'),
    'received', (select coalesce(jsonb_object_agg(method, a), '{}') from (select method, sum(amt) a from money group by method) m),
    'daily', (select coalesce(jsonb_agg(x order by x.d), '[]') from (select d, sum(total) total from s group by d) x),
    'top', (select coalesce(jsonb_agg(x), '[]') from (select name, sum(qty) qty, sum(qty*price) amount from i group by name order by 3 desc limit 10) x)
  ) into res;
  return res;
end $$;

create function public.set_staff(p_id uuid, p_name text, p_role text, p_active boolean) returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_owner() then raise exception 'Owner only'; end if;
  if p_id = auth.uid() and (p_role <> 'owner' or not p_active) then raise exception 'You cannot remove your own owner access'; end if;
  update profiles set full_name = p_name, role = p_role, active = p_active where id = p_id;
end $$;

-- Bulk add products (with optional opening stock) from a CSV. All rows or none.
create function public.import_products(p_rows jsonb) returns int language plpgsql security definer set search_path = public as $$
declare r jsonb; new_id bigint; n int := 0;
begin
  if not is_owner() then raise exception 'Owner only'; end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    insert into products(name, generic_name, category, unit, barcode, price, reorder_level, prescription_only)
    values (btrim(r->>'name'), coalesce(r->>'generic_name',''), coalesce(r->>'category',''), coalesce(nullif(r->>'unit',''),'pack'),
      nullif(btrim(r->>'barcode'),''), (r->>'price')::numeric, coalesce(nullif(r->>'reorder_level','')::int, 10),
      lower(coalesce(r->>'prescription_only','')) in ('yes','true','1'))
    returning id into new_id;
    if coalesce(nullif(r->>'qty','')::int, 0) > 0 then
      perform receive_stock(new_id, (r->>'qty')::int, nullif(r->>'cost','')::numeric, nullif(r->>'expiry','')::date);
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;

revoke execute on all functions in schema public from public, anon;
grant execute on all functions in schema public to authenticated;
-- The public policy on settings needs no function; the login page reads only that table.
