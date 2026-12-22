import type { OrderVerification } from '../types/verification';
import { isSupabaseConfigured, supabase } from '../lib/supabase';

async function buildAuthHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (isSupabaseConfigured && supabase) {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
  }
  return headers;
}

export interface PusatIntegrasiSyncResult {
  orders: OrderVerification[];
  meta: {
    from: string;
    to: string;
    shopeeCount: number;
    tiktokCount: number;
    skippedShipped?: number;
    shopeeTotal?: number;
    tiktokTotal?: number;
    truncated?: boolean;
    shopeeError?: string | null;
    tiktokError?: string | null;
  };
}

export async function fetchOrdersFromPusatIntegrasi(options?: {
  from?: string;
  to?: string;
  limit?: number;
}): Promise<{ ok: true; data: PusatIntegrasiSyncResult } | { ok: false; error: string }> {
  try {
    const params = new URLSearchParams();
    if (options?.from) params.set('from', options.from);
    if (options?.to) params.set('to', options.to);
    params.set('limit', String(options?.limit ?? 200));
    const res = await fetch(`/api/orders?${params.toString()}`, {
      method: 'GET',
      headers: await buildAuthHeaders(),
    });
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      return {
        ok: false,
        error: 'Endpoint proxy /api/orders belum aktif di preview lokal. Uji langsung di URL Vercel produksi.',
      };
    }
    const body = (await res.json()) as {
      orders?: OrderVerification[];
      meta?: PusatIntegrasiSyncResult['meta'];
      error?: string;
    };
    if (!res.ok || !Array.isArray(body.orders) || !body.meta) {
      return {
        ok: false,
        error: body.error || `Gagal menarik pesanan (HTTP ${res.status}).`,
      };
    }
    return {
      ok: true,
      data: { orders: body.orders, meta: body.meta },
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Tidak bisa menghubungi proxy /api/orders.',
    };
  }
}

export interface PusatIntegrasiProductRow {
  sku: string;
  name: string;
  variant: string;
  barcode: string;
  stock: number;
}

export interface PusatIntegrasiProductsResult {
  products: PusatIntegrasiProductRow[];
  meta: {
    shopeeCount: number;
    tiktokCount: number;
    uniqueSkuCount: number;
  };
}

export async function fetchProductsFromPusatIntegrasi(
  limit = 100,
): Promise<{ ok: true; data: PusatIntegrasiProductsResult } | { ok: false; error: string }> {
  try {
    const res = await fetch(`/api/products?limit=${limit}`, {
      method: 'GET',
      headers: await buildAuthHeaders(),
    });
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      return {
        ok: false,
        error: 'Endpoint proxy /api/products belum aktif di preview lokal. Uji langsung di URL Vercel produksi.',
      };
    }
    const body = (await res.json()) as {
      products?: PusatIntegrasiProductRow[];
      meta?: PusatIntegrasiProductsResult['meta'];
      error?: string;
    };
    if (!res.ok || !Array.isArray(body.products) || !body.meta) {
      return {
        ok: false,
        error: body.error || `Gagal menarik SKU produk (HTTP ${res.status}).`,
      };
    }
    return {
      ok: true,
      data: { products: body.products, meta: body.meta },
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Tidak bisa menghubungi proxy /api/products.',
    };
  }
}
