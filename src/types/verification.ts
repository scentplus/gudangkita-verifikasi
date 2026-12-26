export type MarketplacePlatform = 'shopee' | 'tiktok_shop' | 'tokopedia' | 'lazada' | 'whatsapp';
export type VerificationStatus = 'unprocessed' | 'pending' | 'verified' | 'cancelled';

export interface FinishedProduct {
  id: string;
  sku: string;
  name: string;
  variant: string;
  barcode: string;
  stock: number;
  initialStock: number;
}

export interface VerificationItem {
  id: string;
  productId: string;
  sku: string;
  productName: string;
  barcode: string;
  requiredQty: number;
  scannedQty: number;
}

export interface OrderVerification {
  id: string;
  trackingNumber: string;
  orderId: string;
  platform: MarketplacePlatform;
  expedisi: string;
  buyerName: string;
  status: VerificationStatus;
  verifiedBy?: string;
  verifiedAt?: string;
  verifiedAtIso?: string;
  updatedAtIso?: string;
  supervisorOverride?: boolean;
  overrideReason?: string;
  items: VerificationItem[];
}

export interface StockMutation {
  id: string;
  productId: string;
  sku: string;
  productName: string;
  type: 'masuk' | 'keluar' | 'penyesuaian';
  quantity: number;
  referenceTracking?: string;
  referenceOrderId?: string;
  adminName: string;
  note: string;
  createdAt: string;
}

export interface BundleComponent {
  id: string;
  bundleSku: string;
  componentProductId: string;
  qtyPerBundle: number;
}

export interface AppState {
  products: FinishedProduct[];
  orders: OrderVerification[];
  mutations: StockMutation[];
  bundles?: BundleComponent[];
  lastSyncedAt?: string;
}
