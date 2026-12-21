-- =====================================================================
-- GudangKita Verifikasi — Migration: Simpan Hasil Sync Pusat Integrasi
-- Jalankan di Supabase SQL Editor (Project: rdozmxdcofkssvnabwta)
-- =====================================================================

-- 1. Izinkan status 'unprocessed' (Belum Diproses / belum ada resi)
alter table public.order_verifications
  drop constraint if exists order_verifications_status_check;

alter table public.order_verifications
  add constraint order_verifications_status_check
  check (status in ('unprocessed', 'pending', 'verified', 'cancelled'));

-- 2. Izinkan tracking_number kosong (NULL) untuk pesanan yang belum diproses
alter table public.order_verifications
  alter column tracking_number drop not null;

-- 3. Unik per (platform, order_id) agar sync berulang tidak pernah duplikat
create unique index if not exists idx_order_verifications_platform_order
  on public.order_verifications(platform, order_id);

-- 4. Pastikan kolom source & updated_at terindeks untuk sync cepat
create index if not exists idx_order_verifications_updated_at
  on public.order_verifications(updated_at desc);
