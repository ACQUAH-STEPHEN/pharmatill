-- Product pictures. Run ONCE in Supabase > SQL Editor, AFTER schema.sql.
alter table public.products add column if not exists image text not null default '';

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('product-images', 'product-images', true, 1048576, array['image/jpeg'])
on conflict (id) do nothing;
create policy product_img_read on storage.objects for select to authenticated using (bucket_id = 'product-images' and public.is_owner());
create policy product_img_add on storage.objects for insert to authenticated with check (bucket_id = 'product-images' and public.is_owner());
create policy product_img_del on storage.objects for delete to authenticated using (bucket_id = 'product-images' and public.is_owner());

drop function public.stock_list();
create function public.stock_list() returns table(
  id bigint, name text, generic_name text, category text, unit text, barcode text, price numeric,
  reorder_level int, prescription_only boolean, active boolean, image text, stock bigint, expired bigint, next_expiry date)
language sql stable security definer set search_path = public as $$
  select p.id, p.name, p.generic_name, p.category, p.unit, p.barcode, p.price, p.reorder_level, p.prescription_only, p.active, p.image,
    coalesce(sum(b.qty) filter (where b.expiry is null or b.expiry > shop_today()), 0),
    coalesce(sum(b.qty) filter (where b.expiry <= shop_today()), 0),
    min(b.expiry) filter (where b.qty > 0 and b.expiry > shop_today())
  from products p left join batches b on b.product_id = p.id
  where is_active()
  group by p.id order by p.name
$$;
revoke execute on function public.stock_list() from public, anon;
grant execute on function public.stock_list() to authenticated;
