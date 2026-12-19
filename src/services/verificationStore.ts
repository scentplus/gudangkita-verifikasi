import { supabase, isSupabaseConfigured } from '../lib/supabase';
import type {
  AppState,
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

  const [prodRes, ordRes, itemRes, mutRes] = await Promise.all([
    supabase.from('finished_products').select('*').order('created_at', { ascending: false }),
    supabase.from('order_verifications').select('*').order('created_at', { ascending: false }).limit(200),
    supabase.from('order_verification_items').select('*'),
    supabase.from('finished_stock_mutations').select('*').order('created_at', { ascending: false }).limit(100),
  ]);

  if (prodRes.error || ordRes.error || itemRes.error || mutRes.error) {
    console.error('[GudangKita Supabase Fetch Error]', {
      prod: prodRes.error,
      ord: ordRes.error,
      item: itemRes.error,
      mut: mutRes.error,
    });
    return null;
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
  for (const raw of itemRes.data ?? []) {
    const r = raw as Record<string, unknown>;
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

  const orders: OrderVerification[] = (ordRes.data ?? []).map((o: Record<string, unknown>) => ({
    id: String(o.id),
    trackingNumber: String(o.tracking_number),
    orderId: String(o.order_id),
    platform: (o.platform as OrderVerification['platform']) || 'shopee',
    expedisi: String(o.expedisi ?? ''),
    buyerName: String(o.buyer_name ?? '-'),
    status: (o.status as OrderVerification['status']) || 'pending',
    verifiedBy: o.verified_by ? String(o.verified_by) : undefined,
    verifiedAt: formatIsoToWib(o.verified_at ? String(o.verified_at) : null),
    supervisorOverride: Boolean(o.supervisor_override),
    overrideReason: o.override_reason ? String(o.override_reason) : undefined,
    items: itemsByOrder.get(String(o.id)) ?? [],
  }));

  const mutations: StockMutation[] = (mutRes.data ?? []).map((m: Record<string, unknown>) => ({
    id: String(m.id),
    productId: String(m.product_id),
    sku: String(m.sku),
    productName: String(m.product_name),
    type: m.type === 'masuk' ? 'masuk' : 'keluar',
    quantity: Number(m.quantity ?? 0),
    referenceTracking: m.reference_tracking ? String(m.reference_tracking) : undefined,
    referenceOrderId: m.reference_order_id ? String(m.reference_order_id) : undefined,
    adminName: String(m.admin_name ?? 'Admin'),
    note: String(m.note ?? ''),
    createdAt: formatIsoToWib(m.created_at ? String(m.created_at) : null) || '-',
  }));

  return { products, orders, mutations };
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
}): Promise<string | null> {
  if (!isSupabaseConfigured || !supabase) return null;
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
    return null;
  }
  return data?.id ? String(data.id) : null;
}
