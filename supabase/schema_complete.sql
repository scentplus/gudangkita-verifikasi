-- =====================================================================
-- GudangKita Verifikasi — Schema Gabungan Lengkap (Fresh Supabase Project)
-- Jalankan SEKALI di Supabase SQL Editor pada project baru GudangKita.
--
-- Mencakup:
--   1. 5 tabel inti (finished_products, bundle_components,
--      order_verifications, order_verification_items, finished_stock_mutations)
--   2. Status 'unprocessed' & tracking_number nullable + unique (platform, order_id)
--   3. RPC atomik complete_order_verification (mendukung single & bundling)
--   4. GRANT role authenticated & service_role (anon dicabut penuh)
--   5. RLS aktif dengan policy gk_authenticated_only
-- =====================================================================

-- 1. Master Produk Jadi / Stok Alokasi Pesanan (Barcode/QR = SKU)
create table if not exists public.finished_products (
  id uuid primary key default gen_random_uuid(),
  sku text unique not null,
  name text not null,
  variant text,
  barcode text unique not null,
  stock integer not null default 0 check (stock >= 0),
  initial_stock integer not null default 0 check (initial_stock >= 0),
  is_bundle boolean not null default false,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create index if not exists idx_finished_products_barcode on public.finished_products(barcode);

-- 2. Pemetaan Komponen Bundling (mis. 1x Twinpack -> 2x Botol Fisik)
create table if not exists public.bundle_components (
  id uuid primary key default gen_random_uuid(),
  bundle_sku text not null,
  component_product_id uuid not null references public.finished_products(id) on delete cascade,
  qty_per_bundle integer not null default 1 check (qty_per_bundle > 0),
  unique (bundle_sku, component_product_id)
);

-- 3. Daftar Pesanan untuk Verifikasi Admin (sumber: Pusat Integrasi)
create table if not exists public.order_verifications (
  id uuid primary key default gen_random_uuid(),
  tracking_number text unique,
  order_id text not null,
  platform text not null check (platform in ('shopee', 'tiktok_shop', 'tokopedia', 'lazada', 'whatsapp')),
  expedisi text not null default '-',
  buyer_name text,
  status text not null default 'pending' check (status in ('unprocessed', 'pending', 'verified', 'cancelled')),
  verified_by text,
  verified_at timestamptz,
  supervisor_override boolean not null default false,
  override_reason text,
  source text not null default 'pusat_integrasi',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_order_verifications_status on public.order_verifications(status);
create index if not exists idx_order_verifications_tracking on public.order_verifications(tracking_number);
create index if not exists idx_order_verifications_updated_at on public.order_verifications(updated_at desc);
create unique index if not exists idx_order_verifications_platform_order on public.order_verifications(platform, order_id);

-- 4. Rincian Item yang Wajib Di-scan per Pesanan
create table if not exists public.order_verification_items (
  id uuid primary key default gen_random_uuid(),
  verification_id uuid not null references public.order_verifications(id) on delete cascade,
  product_id uuid references public.finished_products(id),
  sku text not null,
  product_name text not null,
  barcode text not null,
  required_qty integer not null check (required_qty > 0),
  scanned_qty integer not null default 0 check (scanned_qty >= 0)
);

create index if not exists idx_ovi_verification_id on public.order_verification_items(verification_id);

-- 5. Log Mutasi Keluar Stok Fisik Alokasi Pesanan
create table if not exists public.finished_stock_mutations (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.finished_products(id) on delete cascade,
  sku text not null,
  product_name text not null,
  type text not null check (type in ('masuk', 'keluar', 'penyesuaian')),
  quantity integer not null check (quantity > 0),
  reference_tracking text,
  reference_order_id text,
  admin_name text not null,
  note text,
  created_at timestamptz not null default now()
);

create index if not exists idx_fsm_created_at on public.finished_stock_mutations(created_at desc);

-- 6. RPC Atomik: Selesaikan Verifikasi & Kurangi Stok Fisik (Single & Bundling)
create or replace function public.complete_order_verification(
  p_verification_id uuid,
  p_admin_name text,
  p_supervisor_override boolean default false,
  p_override_reason text default null
)
returns jsonb
language plpgsql
security definer
as $$
declare
  v_order public.order_verifications%rowtype;
  v_item record;
  v_bc record;
  v_prod public.finished_products%rowtype;
  v_has_bundle boolean;
  v_deduct integer;
begin
  select * into v_order
  from public.order_verifications
  where id = p_verification_id
  for update;

  if not found then
    raise exception 'Data verifikasi pesanan tidak ditemukan.';
  end if;

  if v_order.status = 'cancelled' then
    raise exception 'Pesanan sudah dibatalkan pembeli dan tidak boleh diproses.';
  end if;

  if v_order.status = 'verified' then
    raise exception 'Pesanan ini sudah terverifikasi sebelumnya oleh %.', coalesce(v_order.verified_by, 'Admin');
  end if;

  if not p_supervisor_override then
    if exists (
      select 1 from public.order_verification_items
      where verification_id = p_verification_id and scanned_qty < required_qty
    ) then
      raise exception 'Masih ada item pesanan yang belum selesai di-scan.';
    end if;
  end if;

  for v_item in
    select * from public.order_verification_items
    where verification_id = p_verification_id
  loop
    v_has_bundle := false;

    for v_bc in
      select * from public.bundle_components
      where upper(bundle_sku) = upper(v_item.sku)
    loop
      v_has_bundle := true;
      v_deduct := greatest(1, v_item.required_qty * v_bc.qty_per_bundle);

      select * into v_prod
      from public.finished_products
      where id = v_bc.component_product_id
      for update;

      if found then
        update public.finished_products
        set stock = greatest(0, stock - v_deduct),
            updated_at = now()
        where id = v_prod.id;

        insert into public.finished_stock_mutations (
          product_id, sku, product_name, type, quantity,
          reference_tracking, reference_order_id, admin_name, note
        ) values (
          v_prod.id, v_prod.sku, v_prod.name, 'keluar', v_deduct,
          v_order.tracking_number, v_order.order_id, p_admin_name,
          case
            when p_supervisor_override then coalesce('Override Bundling (' || v_item.sku || '): ' || p_override_reason, 'Override Bundling (' || v_item.sku || ')')
            else 'Verifikasi Bundling (' || v_item.sku || ')'
          end
        );
      end if;
    end loop;

    if not v_has_bundle and v_item.product_id is not null then
      select * into v_prod
      from public.finished_products
      where id = v_item.product_id
      for update;

      if found then
        update public.finished_products
        set stock = greatest(0, stock - v_item.required_qty),
            updated_at = now()
        where id = v_prod.id;

        insert into public.finished_stock_mutations (
          product_id, sku, product_name, type, quantity,
          reference_tracking, reference_order_id, admin_name, note
        ) values (
          v_prod.id, v_prod.sku, v_prod.name, 'keluar', v_item.required_qty,
          v_order.tracking_number, v_order.order_id, p_admin_name,
          case
            when p_supervisor_override then coalesce('Override Supervisor: ' || p_override_reason, 'Override Supervisor')
            else 'Verifikasi Pesanan Admin'
          end
        );
      end if;
    end if;

    if p_supervisor_override and v_item.scanned_qty < v_item.required_qty then
      update public.order_verification_items
      set scanned_qty = required_qty
      where id = v_item.id;
    end if;
  end loop;

  update public.order_verifications
  set status = 'verified',
      verified_by = p_admin_name,
      verified_at = now(),
      supervisor_override = p_supervisor_override,
      override_reason = p_override_reason,
      updated_at = now()
  where id = p_verification_id;

  return jsonb_build_object(
    'ok', true,
    'tracking_number', v_order.tracking_number,
    'verified_by', p_admin_name
  );
end;
$$;

-- 7. Privileges & Row-Level Security (hanya authenticated & service_role; anon dicabut)
grant usage on schema public to authenticated, service_role;

revoke select, insert, update, delete on table
  public.finished_products,
  public.bundle_components,
  public.order_verifications,
  public.order_verification_items,
  public.finished_stock_mutations
from anon;

revoke execute on function public.complete_order_verification(uuid, text, boolean, text)
from anon;

grant select, insert, update, delete on table
  public.finished_products,
  public.bundle_components,
  public.order_verifications,
  public.order_verification_items,
  public.finished_stock_mutations
to authenticated, service_role;

grant execute on function public.complete_order_verification(uuid, text, boolean, text)
to authenticated, service_role;

do $$
declare
  t text;
begin
  foreach t in array array[
    'finished_products',
    'bundle_components',
    'order_verifications',
    'order_verification_items',
    'finished_stock_mutations'
  ]
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists gk_allow_all on public.%I', t);
    execute format('drop policy if exists gk_authenticated_only on public.%I', t);
    execute format(
      'create policy gk_authenticated_only on public.%I for all to authenticated using (true) with check (true)',
      t
    );
  end loop;
end $$;
