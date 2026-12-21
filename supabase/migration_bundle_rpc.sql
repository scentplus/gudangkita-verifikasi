-- =====================================================================
-- GudangKita Verifikasi — Migration: Bundling Deduction di RPC Atomik
-- Jalankan di Supabase SQL Editor (Project: rdozmxdcofkssvnabwta)
-- =====================================================================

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

    -- 1. Cek apakah SKU ini memiliki resep bundling di bundle_components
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

    -- 2. Jika bukan bundling, potong langsung produk tunggal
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
