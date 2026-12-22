-- =====================================================================
-- GudangKita Verifikasi — Migration: Perketat RLS ke User Authenticated
-- PENTING: Buat minimal 1 user admin di Supabase Dashboard:
--   Authentication → Users → Add user → Create new user
-- BARU jalankan SQL ini di SQL Editor (Project: rdozmxdcofkssvnabwta)
-- =====================================================================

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
to authenticated;

grant execute on function public.complete_order_verification(uuid, text, boolean, text)
to authenticated;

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
