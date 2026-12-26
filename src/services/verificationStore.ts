import { supabase, isSupabaseConfigured } from '../lib/supabase';
import type {
  AppState,
  BundleComponent,
  FinishedProduct,
  OrderVerification,
  StockMutation,
  VerificationItem,
} from '../types/verification';

function formatIsoToWib(iso?: string | null): string | undefined {
  if (!iso) return undefined;
  try {
    return (
      new Intl.DateTimeFormat('id-ID', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        timeZone: 'Asia/Jakarta',
      }).format(new Date(iso)) + ' WIB'
    );
  } catch {
    return iso;
  }
}

export async function fetchCloudState(): Promise<AppState | null> {
  if (!isSupabaseConfigured || !supabase) return null;

  const [prodRes, ordRes, mutRes, bundleRes] = await Promise.all([
    supabase.from('finished_products').select('*').order('created_at', { ascending: false }),
    supabase.from('order_verifications').select('*').order('updated_at', { ascending: false }).limit(500),
    supabase.from('finished_stock_mutations').select('*').order('created_at', { ascending: false }).limit(100),
    supabase.from('bundle_components').select('*').order('bundle_sku', { ascending: true }),
  ]);

  if (prodRes.error || ordRes.error || mutRes.error) {
    console.error('[GudangKita Supabase Fetch Error]', {
      prod: prodRes.error,
      ord: ordRes.error,
      mut: mutRes.error,
      bundle: bundleRes.error,
    });
    return null;
  }

  // Ambil item berdasarkan daftar ID order (per chunk 100) agar tidak terpotong batas 1.000 baris PostgREST
  const orderIds = (ordRes.data ?? []).map((o: Record<string, unknown>) => String(o.id));
  const itemRows: Record<string, unknown>[] = [];
  for (let i = 0; i < orderIds.length; i += 100) {
    const chunk = orderIds.slice(i, i + 100);
    const { data, error } = await supabase
      .from('order_verification_items')
      .select('*')
      .in('verification_id', chunk);
    if (error) {
      console.error('[GudangKita Supabase Items Fetch Error]', error);
      continue;
    }
    if (data) itemRows.push(...(data as Record<string, unknown>[]));
  }

  const products: FinishedProduct[] = (prodRes.data ?? []).map((p: Record<string, unknown>) => ({
    id: String(p.id),
    sku: String(p.sku),
    name: String(p.name),
    variant: String(p.variant ?? ''),
    barcode: String(p.barcode),
    stock: Number(p.stock ?? 0),
    initialStock: Number(p.initial_stock ?? p.stock ?? 0),
  }));

  const itemsByOrder = new Map<string, VerificationItem[]>();
  for (const r of itemRows) {
    const vid = String(r.verification_id);
    const list = itemsByOrder.get(vid) ?? [];
    list.push({
      id: String(r.id),
      productId: String(r.product_id ?? ''),
      sku: String(r.sku),
      productName: String(r.product_name),
      barcode: String(r.barcode),
      requiredQty: Number(r.required_qty ?? 1),
      scannedQty: Number(r.scanned_qty ?? 0),
    });
    itemsByOrder.set(vid, list);
  }

  let latestOrderSyncIso = '';
  const orders: OrderVerification[] = (ordRes.data ?? []).map((o: Record<string, unknown>) => {
    const updIso = o.updated_at ? String(o.updated_at) : undefined;
    const verIso = o.verified_at ? String(o.verified_at) : updIso;
    if (updIso && updIso > latestOrderSyncIso) {
      latestOrderSyncIso = updIso;
    }
    return {
      id: String(o.id),
      trackingNumber: o.tracking_number ? String(o.tracking_number) : '',
      orderId: String(o.order_id),
      platform: (o.platform as OrderVerification['platform']) || 'shopee',
      expedisi: String(o.expedisi ?? '-'),
      buyerName: String(o.buyer_name ?? '-'),
      status: (o.status as OrderVerification['status']) || 'pending',
      verifiedBy: o.verified_by ? String(o.verified_by) : undefined,
      verifiedAt: formatIsoToWib(o.verified_at ? String(o.verified_at) : null),
      verifiedAtIso: verIso,
      updatedAtIso: updIso,
      supervisorOverride: Boolean(o.supervisor_override),
      overrideReason: o.override_reason ? String(o.override_reason) : undefined,
      items: itemsByOrder.get(String(o.id)) ?? [],
    };
  });

  const mutations: StockMutation[] = (mutRes.data ?? []).map((m: Record<string, unknown>) => ({
    id: String(m.id),
    productId: String(m.product_id),
    sku: String(m.sku),
    productName: String(m.product_name),
    type: m.type === 'masuk' || m.type === 'penyesuaian' ? m.type : 'keluar',
    quantity: Number(m.quantity ?? 0),
    referenceTracking: m.reference_tracking ? String(m.reference_tracking) : undefined,
    referenceOrderId: m.reference_order_id ? String(m.reference_order_id) : undefined,
    adminName: String(m.admin_name ?? 'Admin'),
    note: String(m.note ?? ''),
    createdAt: formatIsoToWib(m.created_at ? String(m.created_at) : null) || '-',
  }));

  const bundles: BundleComponent[] = (bundleRes.data ?? []).map((b: Record<string, unknown>) => ({
    id: String(b.id),
    bundleSku: String(b.bundle_sku).toUpperCase(),
    componentProductId: String(b.component_product_id),
    qtyPerBundle: Math.max(1, Number(b.qty_per_bundle ?? 1)),
  }));

  const lastSyncedAt = latestOrderSyncIso ? formatIsoToWib(latestOrderSyncIso) : undefined;
  return { products, orders, mutations, bundles, lastSyncedAt };
}

export async function syncItemScanProgress(itemId: string, scannedQty: number): Promise<void> {
  if (!isSupabaseConfigured || !supabase) return;
  const { error } = await supabase
    .from('order_verification_items')
    .update({ scanned_qty: scannedQty })
    .eq('id', itemId);
  if (error) console.error('[Supabase scan progress error]', error);
}

export async function syncCompleteVerification(
  verificationId: string,
  adminName: string,
  supervisorOverride: boolean,
  overrideReason?: string,
): Promise<{ ok: boolean; error?: string }> {
  if (!isSupabaseConfigured || !supabase) return { ok: true };
  const { error } = await supabase.rpc('complete_order_verification', {
    p_verification_id: verificationId,
    p_admin_name: adminName,
    p_supervisor_override: supervisorOverride,
    p_override_reason: overrideReason || null,
  });
  if (error) {
    console.error('[Supabase complete_order_verification error]', error);
    return { ok: false, error: error.message };
  }
  return { ok: true };
}

export async function syncInsertProduct(product: {
  sku: string;
  name: string;
  variant: string;
  barcode: string;
  stock: number;
}): Promise<{ ok: boolean; id?: string; error?: string }> {
  if (!isSupabaseConfigured || !supabase) return { ok: true };
  const { data, error } = await supabase
    .from('finished_products')
    .insert({
      sku: product.sku,
      name: product.name,
      variant: product.variant,
      barcode: product.barcode,
      stock: product.stock,
      initial_stock: product.stock,
    })
    .select('id')
    .single();
  if (error) {
    console.error('[Supabase insert product error]', error);
    return { ok: false, error: error.message };
  }
  return { ok: true, id: data?.id ? String(data.id) : undefined };
}

export async function syncUpdateProductStock(input: {
  productId: string;
  sku: string;
  productName: string;
  prevStock: number;
  newStock: number;
  adminName: string;
  note?: string;
}): Promise<{ ok: boolean; error?: string }> {
  if (!isSupabaseConfigured || !supabase) return { ok: true };
  const targetStock = Math.max(0, Math.floor(input.newStock));
  const diff = targetStock - input.prevStock;

  const { error: updErr } = await supabase
    .from('finished_products')
    .update({
      stock: targetStock,
      updated_at: new Date().toISOString(),
    })
    .eq('id', input.productId);

  if (updErr) {
    console.error('[Supabase update product stock error]', updErr);
    return { ok: false, error: updErr.message };
  }

  if (diff !== 0) {
    const mutType: 'masuk' | 'penyesuaian' = diff > 0 ? 'masuk' : 'penyesuaian';
    const defaultNote =
      diff > 0
        ? `Stok masuk (${input.prevStock} -> ${targetStock})`
        : `Penyesuaian opname (${input.prevStock} -> ${targetStock})`;
    const { error: mutErr } = await supabase.from('finished_stock_mutations').insert({
      product_id: input.productId,
      sku: input.sku,
      product_name: input.productName,
      type: mutType,
      quantity: Math.abs(diff),
      admin_name: input.adminName,
      note: input.note?.trim() || defaultNote,
    });
    if (mutErr) {
      console.error('[Supabase insert stock mutation error]', mutErr);
      return {
        ok: false,
        error: `Stok tersimpan, tetapi gagal catat log mutasi: ${mutErr.message}`,
      };
    }
  }

  return { ok: true };
}

export async function syncUpsertProductsBulk(
  rows: Array<{ sku: string; name: string; variant: string; barcode: string; stock: number }>,
): Promise<{ ok: boolean; count: number; error?: string }> {
  if (!isSupabaseConfigured || !supabase) {
    return { ok: false, count: 0, error: 'Supabase belum dikonfigurasi.' };
  }
  if (rows.length === 0) return { ok: true, count: 0 };

  const nowIso = new Date().toISOString();
  const payload = rows.map((r) => ({
    sku: r.sku,
    name: r.name,
    variant: r.variant || 'Produk Jadi',
    barcode: r.barcode,
    stock: r.stock,
    initial_stock: r.stock,
    updated_at: nowIso,
  }));

  const { error } = await supabase
    .from('finished_products')
    .upsert(payload, { onConflict: 'sku' });

  if (error) {
    console.error('[Supabase bulk product upsert error]', error);
    return { ok: false, count: 0, error: error.message };
  }
  return { ok: true, count: rows.length };
}

function isUuid(val: string | undefined | null): boolean {
  return Boolean(val && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val));
}

export async function syncUpsertOrdersToCloud(
  incoming: OrderVerification[],
  products: FinishedProduct[],
): Promise<{ ok: boolean; saved: number; skippedLocked: number; error?: string }> {
  if (!isSupabaseConfigured || !supabase) {
    return { ok: false, saved: 0, skippedLocked: 0, error: 'Supabase belum dikonfigurasi.' };
  }
  if (incoming.length === 0) {
    return { ok: true, saved: 0, skippedLocked: 0 };
  }

  // Ambil status eksisting agar pesanan verified/cancelled di DB tidak pernah tertimpa
  const orderIds = Array.from(new Set(incoming.map((o) => o.orderId).filter(Boolean)));
  const { data: existingRows, error: fetchErr } = await supabase
    .from('order_verifications')
    .select('id, platform, order_id, status')
    .in('order_id', orderIds);

  if (fetchErr) {
    console.error('[Supabase sync lookup error]', fetchErr);
    return { ok: false, saved: 0, skippedLocked: 0, error: fetchErr.message };
  }

  const existingMap = new Map<string, { id: string; status: string }>();
  for (const r of existingRows ?? []) {
    existingMap.set(`${r.platform}:${r.order_id}`, {
      id: String(r.id),
      status: String(r.status),
    });
  }

  const productByCode = new Map<string, FinishedProduct>();
  for (const p of products) {
    productByCode.set(p.sku.toUpperCase(), p);
    productByCode.set(p.barcode.toUpperCase(), p);
  }

  let saved = 0;
  let skippedLocked = 0;
  const nowIso = new Date().toISOString();

  // Deduplikasi & skip pesanan yang sudah dikunci (verified/cancelled) di DB
  // (mencegah error Postgres "ON CONFLICT DO UPDATE cannot affect row a second time")
  const seenBatchKeys = new Set<string>();
  const toUpsert = incoming.filter((o) => {
    const key = `${o.platform}:${o.orderId}`;
    if (seenBatchKeys.has(key)) return false;
    seenBatchKeys.add(key);
    const existing = existingMap.get(key);
    if (existing && (existing.status === 'verified' || existing.status === 'cancelled')) {
      skippedLocked += 1;
      return false;
    }
    return true;
  });

  if (toUpsert.length === 0) {
    return { ok: true, saved: 0, skippedLocked };
  }

  const headerPayload = toUpsert.map((o) => ({
    platform: o.platform,
    order_id: o.orderId,
    tracking_number: o.trackingNumber.trim() || null,
    expedisi: o.expedisi || '-',
    buyer_name: o.buyerName || '-',
    status: o.status,
    source: 'pusat_integrasi',
    updated_at: nowIso,
  }));

  const { data: upsertedRows, error: upsertErr } = await supabase
    .from('order_verifications')
    .upsert(headerPayload, { onConflict: 'platform,order_id' })
    .select('id, platform, order_id');

  if (upsertErr) {
    console.error('[Supabase sync upsert error]', upsertErr);
    return {
      ok: false,
      saved: 0,
      skippedLocked,
      error: `${upsertErr.message} (Pastikan supabase/migration_sync_pusat_integrasi.sql sudah dijalankan di SQL Editor.)`,
    };
  }

  const idByKey = new Map<string, string>();
  for (const r of upsertedRows ?? []) {
    idByKey.set(`${r.platform}:${r.order_id}`, String(r.id));
  }

  // Untuk pesanan baru yang belum punya item di DB, masukkan rincian itemnya
  const newVerificationIds: string[] = [];
  for (const o of toUpsert) {
    const key = `${o.platform}:${o.orderId}`;
    const vid = idByKey.get(key);
    if (vid && !existingMap.has(key)) {
      newVerificationIds.push(vid);
    }
  }

  const itemPayload: Array<{
    verification_id: string;
    product_id: string | null;
    sku: string;
    product_name: string;
    barcode: string;
    required_qty: number;
    scanned_qty: number;
  }> = [];

  for (const o of toUpsert) {
    const key = `${o.platform}:${o.orderId}`;
    const vid = idByKey.get(key);
    if (!vid || existingMap.has(key)) continue;
    for (const it of o.items) {
      const matched =
        productByCode.get(it.sku.toUpperCase()) || productByCode.get(it.barcode.toUpperCase());
      const resolvedProdId = matched?.id ?? (isUuid(it.productId) ? it.productId : null);
      itemPayload.push({
        verification_id: vid,
        product_id: isUuid(resolvedProdId) ? resolvedProdId : null,
        sku: it.sku,
        product_name: it.productName,
        barcode: matched?.barcode || it.barcode,
        required_qty: Math.max(1, it.requiredQty),
        scanned_qty: 0,
      });
    }
    saved += 1;
  }

  if (itemPayload.length > 0) {
    const { error: itemErr } = await supabase.from('order_verification_items').insert(itemPayload);
    if (itemErr) {
      console.error('[Supabase sync items insert error]', itemErr);
      return {
        ok: false,
        saved,
        skippedLocked,
        error: `Header tersimpan, tetapi gagal menyimpan item pesanan: ${itemErr.message}`,
      };
    }
  }

  return { ok: true, saved: saved + (toUpsert.length - newVerificationIds.length), skippedLocked };
}

export async function syncUpsertBundleComponent(input: {
  bundleSku: string;
  componentProductId: string;
  qtyPerBundle: number;
}): Promise<{ ok: boolean; id?: string; error?: string }> {
  if (!isSupabaseConfigured || !supabase) {
    return { ok: false, error: 'Supabase belum dikonfigurasi.' };
  }
  const { data, error } = await supabase
    .from('bundle_components')
    .upsert(
      {
        bundle_sku: input.bundleSku.trim().toUpperCase(),
        component_product_id: input.componentProductId,
        qty_per_bundle: Math.max(1, input.qtyPerBundle),
      },
      { onConflict: 'bundle_sku,component_product_id' },
    )
    .select('id')
    .single();
  if (error) {
    console.error('[Supabase upsert bundle_components error]', error);
    return { ok: false, error: error.message };
  }
  return { ok: true, id: data?.id ? String(data.id) : undefined };
}

export async function syncDeleteBundleComponent(id: string): Promise<{ ok: boolean; error?: string }> {
  if (!isSupabaseConfigured || !supabase) {
    return { ok: false, error: 'Supabase belum dikonfigurasi.' };
  }
  const { error } = await supabase.from('bundle_components').delete().eq('id', id);
  if (error) {
    console.error('[Supabase delete bundle_components error]', error);
    return { ok: false, error: error.message };
  }
  return { ok: true };
}
