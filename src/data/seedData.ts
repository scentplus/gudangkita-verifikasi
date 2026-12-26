import type { AppState } from '../types/verification';

export const STORAGE_KEY = 'gudangkita_verifikasi_state_v2';

export function createInitialState(): AppState {
  return {
    products: [
      {
        id: 'prod-dom-50',
        sku: 'SP-DOM-50',
        name: 'Parfum Dominant 50ml',
        variant: '50ml EDP',
        barcode: '8997001001012',
        stock: 120,
        initialStock: 120,
      },
      {
        id: 'prod-sig-50',
        sku: 'SP-SIG-50',
        name: 'Parfum Signature 50ml',
        variant: '50ml EDP',
        barcode: '8997001001029',
        stock: 95,
        initialStock: 95,
      },
      {
        id: 'prod-925-50',
        sku: 'SP-925-50',
        name: 'Parfum 925 50ml',
        variant: '50ml EDP',
        barcode: '8997001001036',
        stock: 80,
        initialStock: 80,
      },
      {
        id: 'prod-fiore-35',
        sku: 'SP-FIO-35',
        name: 'Parfum Fiore 35ml',
        variant: '35ml EDP',
        barcode: '8997001001043',
        stock: 64,
        initialStock: 64,
      },
    ],
    orders: [
      {
        id: 'ord-001',
        trackingNumber: 'SPXID0612889901',
        orderId: '26121988A1K2P',
        platform: 'shopee',
        expedisi: 'Shopee Express',
        buyerName: 'Rina Kusuma',
        status: 'pending',
        items: [
          {
            id: 'item-001-a',
            productId: 'prod-dom-50',
            sku: 'SP-DOM-50',
            productName: 'Parfum Dominant 50ml',
            barcode: '8997001001012',
            requiredQty: 2,
            scannedQty: 0,
          },
        ],
      },
      {
        id: 'ord-002',
        trackingNumber: 'JX6612004581',
        orderId: 'TT57991028371',
        platform: 'tiktok_shop',
        expedisi: 'J&T Express',
        buyerName: 'Dimas Pratama',
        status: 'pending',
        items: [
          {
            id: 'item-002-a',
            productId: 'prod-dom-50',
            sku: 'SP-DOM-50',
            productName: 'Parfum Dominant 50ml',
            barcode: '8997001001012',
            requiredQty: 1,
            scannedQty: 0,
          },
          {
            id: 'item-002-b',
            productId: 'prod-sig-50',
            sku: 'SP-SIG-50',
            productName: 'Parfum Signature 50ml',
            barcode: '8997001001029',
            requiredQty: 1,
            scannedQty: 0,
          },
        ],
      },
      {
        id: 'ord-005',
        trackingNumber: '',
        orderId: '26122199NEW01',
        platform: 'shopee',
        expedisi: 'Menunggu Cetak Resi',
        buyerName: 'Bima Wijaya',
        status: 'unprocessed',
        items: [
          {
            id: 'item-005-a',
            productId: 'prod-925-50',
            sku: 'SP-925-50',
            productName: 'Parfum 925 50ml',
            barcode: '8997001001036',
            requiredQty: 1,
            scannedQty: 0,
          },
        ],
      },
      {
        id: 'ord-003',
        trackingNumber: 'SPXID0612990000',
        orderId: '26121977CANCELED',
        platform: 'shopee',
        expedisi: 'Shopee Express',
        buyerName: 'Fajar Nugroho',
        status: 'cancelled',
        items: [
          {
            id: 'item-003-a',
            productId: 'prod-925-50',
            sku: 'SP-925-50',
            productName: 'Parfum 925 50ml',
            barcode: '8997001001036',
            requiredQty: 1,
            scannedQty: 0,
          },
        ],
      },
      {
        id: 'ord-004',
        trackingNumber: 'JT9920118842',
        orderId: 'TT57991001122',
        platform: 'tiktok_shop',
        expedisi: 'J&T Express',
        buyerName: 'Nadia Putri',
        status: 'verified',
        verifiedBy: 'Admin Sinta',
        verifiedAt: '19 Des 2026, 14:12 WIB',
        verifiedAtIso: '2026-12-19T07:12:00.000Z',
        items: [
          {
            id: 'item-004-a',
            productId: 'prod-fiore-35',
            sku: 'SP-FIO-35',
            productName: 'Parfum Fiore 35ml',
            barcode: '8997001001043',
            requiredQty: 2,
            scannedQty: 2,
          },
        ],
      },
    ],
    mutations: [
      {
        id: 'mut-001',
        productId: 'prod-fiore-35',
        sku: 'SP-FIO-35',
        productName: 'Parfum Fiore 35ml',
        type: 'keluar',
        quantity: 2,
        referenceTracking: 'JT9920118842',
        referenceOrderId: 'TT57991001122',
        adminName: 'Admin Sinta',
        note: 'Verifikasi Pesanan Admin',
        createdAt: '19 Des 2026, 14:12 WIB',
      },
    ],
  };
}

export function loadState(): AppState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createInitialState();
    const parsed = JSON.parse(raw) as AppState;
    if (!Array.isArray(parsed.products) || !Array.isArray(parsed.orders)) {
      return createInitialState();
    }
    return parsed;
  } catch {
    return createInitialState();
  }
}

export function saveState(state: AppState): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage quota errors
  }
}
