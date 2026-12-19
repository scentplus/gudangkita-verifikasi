import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ScanBarcode,
  PackageCheck,
  Boxes,
  ClipboardList,
  Volume2,
  VolumeX,
  CheckCircle2,
  AlertTriangle,
  ShieldAlert,
  RotateCcw,
  Download,
  Plus,
  Search,
  UserCheck,
  LogOut,
} from 'lucide-react';
import type { AppState, OrderVerification } from './types/verification';
import { createInitialState, loadState, saveState, STORAGE_KEY } from './data/seedData';
import { isSupabaseConfigured } from './lib/supabase';
import {
  fetchCloudState,
  syncCompleteVerification,
  syncInsertProduct,
  syncItemScanProgress,
} from './services/verificationStore';
import { playFeedback, unlockAudio } from './utils/scanAudio';
import {
  LoginPage,
  type AuthSession,
  loadAuthSession,
  touchAuthSession,
  clearAuthSession,
} from './components/LoginPage';

type ActiveTab = 'verify' | 'stock' | 'audit';

const PLATFORM_LABEL: Record<string, string> = {
  shopee: 'Shopee',
  tiktok_shop: 'TikTok Shop',
  tokopedia: 'Tokopedia',
  lazada: 'Lazada',
  whatsapp: 'WhatsApp',
};

function nowWibLabel(): string {
  return (
    new Intl.DateTimeFormat('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Asia/Jakarta',
    }).format(new Date()) + ' WIB'
  );
}

export default function App() {
  const [session, setSession] = useState<AuthSession | null>(() => loadAuthSession());
  const [state, setState] = useState<AppState>(() => loadState());
  const [activeTab, setActiveTab] = useState<ActiveTab>('verify');
  const [adminName, setAdminName] = useState<string>(() => localStorage.getItem('gk_admin_name') || 'Admin Sinta');
  const [soundOn, setSoundOn] = useState<boolean>(() => localStorage.getItem('gk_sound_on') !== '0');

  // Layar Verifikasi
  const [trackingInput, setTrackingInput] = useState('');
  const [productInput, setProductInput] = useState('');
  const [activeOrderId, setActiveOrderId] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ kind: 'ok' | 'err' | 'info'; text: string } | null>(null);
  const [overrideOpen, setOverrideOpen] = useState(false);
  const [overrideReason, setOverrideReason] = useState('');

  // Stok & Audit
  const [auditFilter, setAuditFilter] = useState<'all' | 'pending' | 'verified' | 'cancelled'>('all');
  const [auditSearch, setAuditSearch] = useState('');
  const [newSku, setNewSku] = useState('');
  const [newName, setNewName] = useState('');
  const [newBarcode, setNewBarcode] = useState('');
  const [newStock, setNewStock] = useState('50');

  const trackingRef = useRef<HTMLInputElement>(null);
  const productRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    saveState(state);
  }, [state]);

  // Muat data live dari Supabase saat env sudah diisi
  useEffect(() => {
    if (!isSupabaseConfigured || !session) return;
    let active = true;
    void fetchCloudState().then((cloud) => {
      if (active && cloud && (cloud.products.length > 0 || cloud.orders.length > 0)) {
        setState(cloud);
      }
    });
    return () => {
      active = false;
    };
  }, [session]);

  useEffect(() => {
    localStorage.setItem('gk_admin_name', adminName);
  }, [adminName]);

  // 15-minute idle session timeout watcher
  useEffect(() => {
    if (!session) return;
    const onActivity = () => {
      const refreshed = touchAuthSession();
      if (!refreshed) setSession(null);
    };
    const events: (keyof WindowEventMap)[] = ['pointerdown', 'keydown', 'scroll', 'touchstart'];
    events.forEach((ev) => window.addEventListener(ev, onActivity, { passive: true }));
    const timer = window.setInterval(() => {
      if (!loadAuthSession()) setSession(null);
    }, 30_000);
    return () => {
      events.forEach((ev) => window.removeEventListener(ev, onActivity));
      window.clearInterval(timer);
    };
  }, [session]);

  const handleLogout = () => {
    clearAuthSession();
    setSession(null);
  };

  const activeOrder: OrderVerification | null = useMemo(
    () => state.orders.find((o) => o.id === activeOrderId) ?? null,
    [state.orders, activeOrderId],
  );

  const stats = useMemo(() => {
    const pending = state.orders.filter((o) => o.status === 'pending').length;
    const verified = state.orders.filter((o) => o.status === 'verified').length;
    const cancelled = state.orders.filter((o) => o.status === 'cancelled').length;
    const totalStock = state.products.reduce((acc, p) => acc + p.stock, 0);
    return { pending, verified, cancelled, totalStock };
  }, [state]);

  const handleToggleSound = () => {
    unlockAudio();
    setSoundOn((prev) => {
      const next = !prev;
      localStorage.setItem('gk_sound_on', next ? '1' : '0');
      return next;
    });
  };

  const handleResetDemo = () => {
    localStorage.removeItem(STORAGE_KEY);
    setState(createInitialState());
    setActiveOrderId(null);
    setTrackingInput('');
    setProductInput('');
    setBanner({ kind: 'info', text: 'Data uji coba berhasil dikembalikan ke kondisi awal.' });
  };

  const openOrderByTracking = (rawCode: string) => {
    unlockAudio();
    const code = rawCode.trim().toUpperCase();
    if (!code) return;

    const found = state.orders.find((o) => o.trackingNumber.toUpperCase() === code || o.orderId.toUpperCase() === code);
    setTrackingInput('');

    if (!found) {
      playFeedback('error', soundOn);
      setActiveOrderId(null);
      setBanner({ kind: 'err', text: `Resi "${code}" tidak ditemukan di daftar pesanan Pusat Integrasi.` });
      trackingRef.current?.focus();
      return;
    }

    if (found.status === 'cancelled') {
      playFeedback('error', soundOn);
      setActiveOrderId(found.id);
      setBanner({
        kind: 'err',
        text: `TOLAK PAKET! Pesanan ${found.trackingNumber} (${found.buyerName}) sudah DIBATALKAN pembeli.`,
      });
      trackingRef.current?.focus();
      return;
    }

    if (found.status === 'verified') {
      playFeedback('error', soundOn);
      setActiveOrderId(found.id);
      setBanner({
        kind: 'err',
        text: `Resi ${found.trackingNumber} sudah TERVERIFIKASI sebelumnya oleh ${found.verifiedBy} (${found.verifiedAt}).`,
      });
      trackingRef.current?.focus();
      return;
    }

    playFeedback('step', soundOn);
    setActiveOrderId(found.id);
    setBanner({
      kind: 'info',
      text: `Resi ${found.trackingNumber} terbuka. Silakan scan barcode produk sesuai daftar di bawah.`,
    });
    setTimeout(() => productRef.current?.focus(), 40);
  };

  const completeOrder = (order: OrderVerification, isOverride = false, reason = '') => {
    const timestamp = nowWibLabel();
    const pic = adminName.trim() || 'Admin';

    setState((prev) => {
      const nextProducts = prev.products.map((p) => {
        const matchedItems = order.items.filter((it) => it.productId === p.id);
        if (!matchedItems.length) return p;
        const deduct = matchedItems.reduce((sum, it) => sum + it.requiredQty, 0);
        return { ...p, stock: Math.max(0, p.stock - deduct) };
      });

      const newMutations = order.items.map((it) => ({
        id: `mut-${Date.now()}-${it.id}`,
        productId: it.productId,
        sku: it.sku,
        productName: it.productName,
        type: 'keluar' as const,
        quantity: it.requiredQty,
        referenceTracking: order.trackingNumber,
        referenceOrderId: order.orderId,
        adminName: pic,
        note: isOverride ? `Override Supervisor: ${reason}` : 'Verifikasi Pesanan Admin',
        createdAt: timestamp,
      }));

      const nextOrders = prev.orders.map((o) =>
        o.id === order.id
          ? {
              ...o,
              status: 'verified' as const,
              verifiedBy: pic,
              verifiedAt: timestamp,
              supervisorOverride: isOverride,
              overrideReason: isOverride ? reason : undefined,
              items: o.items.map((it) => ({ ...it, scannedQty: it.requiredQty })),
            }
          : o,
      );

      return {
        products: nextProducts,
        orders: nextOrders,
        mutations: [...newMutations, ...prev.mutations],
      };
    });

    void syncCompleteVerification(order.id, pic, isOverride, reason || undefined);
    playFeedback('complete', soundOn);
    setBanner({
      kind: 'ok',
      text: `SELESAI! Resi ${order.trackingNumber} terverifikasi oleh ${pic}. Stok fisik parfum jadi otomatis berkurang & paket siap ke Meja Packing.`,
    });
    setOverrideOpen(false);
    setOverrideReason('');
    setTimeout(() => trackingRef.current?.focus(), 60);
  };

  const scanProductBarcode = (rawBarcode: string) => {
    unlockAudio();
    const code = rawBarcode.trim().toUpperCase();
    setProductInput('');
    if (!code || !activeOrder || activeOrder.status !== 'pending') return;

    const itemIdx = activeOrder.items.findIndex(
      (it) => it.barcode.toUpperCase() === code || it.sku.toUpperCase() === code,
    );

    if (itemIdx === -1) {
      playFeedback('error', soundOn);
      setBanner({
        kind: 'err',
        text: `SALAH VARIAN! Barcode "${code}" tidak ada dalam pesanan ${activeOrder.trackingNumber}. Cek ulang fisik botol.`,
      });
      productRef.current?.focus();
      return;
    }

    const targetItem = activeOrder.items[itemIdx];
    if (targetItem.scannedQty >= targetItem.requiredQty) {
      playFeedback('error', soundOn);
      setBanner({
        kind: 'err',
        text: `JUMLAH BERLEBIH! "${targetItem.productName}" sudah lengkap (${targetItem.scannedQty}/${targetItem.requiredQty}).`,
      });
      productRef.current?.focus();
      return;
    }

    const updatedItems = activeOrder.items.map((it, i) =>
      i === itemIdx ? { ...it, scannedQty: it.scannedQty + 1 } : it,
    );
    const updatedOrder: OrderVerification = { ...activeOrder, items: updatedItems };
    const allDone = updatedItems.every((it) => it.scannedQty >= it.requiredQty);

    if (allDone) {
      completeOrder(updatedOrder, false);
    } else {
      setState((prev) => ({
        ...prev,
        orders: prev.orders.map((o) => (o.id === activeOrder.id ? updatedOrder : o)),
      }));
      void syncItemScanProgress(targetItem.id, targetItem.scannedQty + 1);
      playFeedback('step', soundOn);
      setBanner({
        kind: 'ok',
        text: `Cocok: ${targetItem.productName} (${targetItem.scannedQty + 1}/${targetItem.requiredQty}). Lanjut scan item berikutnya.`,
      });
      productRef.current?.focus();
    }
  };

  const handleAddProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSku.trim() || !newName.trim() || !newBarcode.trim()) return;
    const qty = Math.max(0, parseInt(newStock, 10) || 0);
    const sku = newSku.trim().toUpperCase();
    const name = newName.trim();
    const barcode = newBarcode.trim().toUpperCase();
    const cloudId = await syncInsertProduct({ sku, name, variant: 'Produk Jadi', barcode, stock: qty });
    setState((prev) => ({
      ...prev,
      products: [
        {
          id: cloudId || `prod-${Date.now()}`,
          sku,
          name,
          variant: 'Produk Jadi',
          barcode,
          stock: qty,
          initialStock: qty,
        },
        ...prev.products,
      ],
    }));
    setNewSku('');
    setNewName('');
    setNewBarcode('');
    setNewStock('50');
  };

  const handleExportCsv = () => {
    const headers = ['No_Resi', 'Order_ID', 'Platform', 'Ekspedisi', 'Pembeli', 'Status', 'Admin', 'Waktu_Verifikasi'];
    const rows = state.orders.map((o) => [
      o.trackingNumber,
      o.orderId,
      PLATFORM_LABEL[o.platform] || o.platform,
      o.expedisi,
      o.buyerName,
      o.status,
      o.verifiedBy || '-',
      o.verifiedAt || '-',
    ]);
    const csv = [headers, ...rows].map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `verifikasi-gudangkita-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
  };

  const filteredOrders = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    return state.orders.filter((o) => {
      if (auditFilter !== 'all' && o.status !== auditFilter) return false;
      if (!q) return true;
      return (
        o.trackingNumber.toLowerCase().includes(q) ||
        o.orderId.toLowerCase().includes(q) ||
        o.buyerName.toLowerCase().includes(q) ||
        (o.verifiedBy || '').toLowerCase().includes(q)
      );
    });
  }, [state.orders, auditFilter, auditSearch]);

  if (!session) {
    return (
      <LoginPage
        onLoginSuccess={(nextSession) => {
          setSession(nextSession);
        }}
      />
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 bg-white border-b border-slate-200">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-slate-900 text-white flex items-center justify-center shrink-0">
              <PackageCheck className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-sm sm:text-base font-extrabold tracking-tight text-slate-900 leading-tight">
                GudangKita • Verifikasi Pesanan
              </h1>
              <p className="text-[11px] text-slate-500">
                Divisi Admin (Scan Resi &amp; Produk) • {isSupabaseConfigured ? 'Supabase Aktif' : 'Mode Uji Coba Lokal'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <label className="hidden sm:flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-xs">
              <UserCheck className="w-3.5 h-3.5 text-slate-500" />
              <input
                type="text"
                value={adminName}
                onChange={(e) => setAdminName(e.target.value)}
                aria-label="Nama Admin"
                className="w-28 bg-transparent font-semibold text-slate-800 focus:outline-none"
              />
            </label>
            <button
              type="button"
              onClick={handleToggleSound}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-semibold cursor-pointer ${
                soundOn
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-slate-200 bg-white text-slate-500'
              }`}
            >
              {soundOn ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">{soundOn ? 'Beep ON' : 'Mute'}</span>
            </button>
            <button
              type="button"
              onClick={handleResetDemo}
              title="Reset data demo"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-600 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Reset</span>
            </button>
            <button
              type="button"
              onClick={handleLogout}
              title="Keluar dari sesi"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-xs font-semibold text-rose-700 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Keluar</span>
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="max-w-6xl mx-auto px-4 sm:px-6 flex items-center gap-6 border-t border-slate-100 text-xs overflow-x-auto">
          <button
            type="button"
            onClick={() => setActiveTab('verify')}
            className={`py-3 inline-flex items-center gap-2 border-b-2 font-semibold whitespace-nowrap cursor-pointer ${
              activeTab === 'verify'
                ? 'border-slate-900 text-slate-900'
                : 'border-transparent text-slate-500 hover:text-slate-900'
            }`}
          >
            <ScanBarcode className="w-4 h-4" />
            <span>Verifikasi Pesanan</span>
            <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-bold tabular">
              {stats.pending}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('stock')}
            className={`py-3 inline-flex items-center gap-2 border-b-2 font-semibold whitespace-nowrap cursor-pointer ${
              activeTab === 'stock'
                ? 'border-slate-900 text-slate-900'
                : 'border-transparent text-slate-500 hover:text-slate-900'
            }`}
          >
            <Boxes className="w-4 h-4" />
            <span>Stok Parfum Jadi</span>
            <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-bold tabular">
              {stats.totalStock}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('audit')}
            className={`py-3 inline-flex items-center gap-2 border-b-2 font-semibold whitespace-nowrap cursor-pointer ${
              activeTab === 'audit'
                ? 'border-slate-900 text-slate-900'
                : 'border-transparent text-slate-500 hover:text-slate-900'
            }`}
          >
            <ClipboardList className="w-4 h-4" />
            <span>Riwayat &amp; Audit</span>
            <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-bold tabular">
              {stats.verified}
            </span>
          </button>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 sm:px-6 py-6 space-y-6">
        {/* TAB 1: VERIFIKASI PESANAN */}
        {activeTab === 'verify' && (
          <div className="space-y-5">
            {/* Step 1: Scan Resi */}
            <section className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">1. Scan Nomor Resi / Nomor Pesanan</h2>
                  <p className="text-xs text-slate-500">
                    Scan label resi yang baru dicetak Admin dari Gurita / Marketplace.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span className="text-slate-400">Uji cepat:</span>
                  {state.orders.slice(0, 3).map((o) => (
                    <button
                      key={o.id}
                      type="button"
                      onClick={() => openOrderByTracking(o.trackingNumber)}
                      className={`px-2 py-1 rounded-md border font-mono font-semibold cursor-pointer ${
                        o.status === 'cancelled'
                          ? 'border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100'
                          : o.status === 'verified'
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                            : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {o.trackingNumber}
                    </button>
                  ))}
                </div>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  openOrderByTracking(trackingInput);
                }}
                className="flex gap-2"
              >
                <input
                  ref={trackingRef}
                  type="text"
                  value={trackingInput}
                  onChange={(e) => setTrackingInput(e.target.value)}
                  placeholder="Arahkan scanner ke barcode resi (contoh: SPXID0612889901)..."
                  autoFocus
                  className="flex-1 h-12 px-4 rounded-xl border border-slate-300 bg-slate-50 font-mono text-sm font-semibold text-slate-900 focus:outline-none focus:bg-white focus:border-slate-900"
                />
                <button
                  type="submit"
                  className="px-5 h-12 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold cursor-pointer shrink-0"
                >
                  Cek Resi
                </button>
              </form>

              {banner && (
                <div
                  className={`p-3.5 rounded-xl border text-xs font-semibold flex items-center gap-2.5 ${
                    banner.kind === 'ok'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : banner.kind === 'err'
                        ? 'bg-rose-50 border-rose-200 text-rose-800'
                        : 'bg-slate-100 border-slate-200 text-slate-800'
                  }`}
                >
                  {banner.kind === 'ok' ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-600" />
                  ) : banner.kind === 'err' ? (
                    <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
                  ) : (
                    <ScanBarcode className="w-4 h-4 shrink-0 text-slate-600" />
                  )}
                  <span>{banner.text}</span>
                </div>
              )}
            </section>

            {/* Step 2: Checklist & Scan Barcode Produk */}
            {activeOrder && (
              <section
                className={`bg-white rounded-2xl p-5 shadow-xs space-y-5 border-2 ${
                  activeOrder.status === 'verified'
                    ? 'border-emerald-500'
                    : activeOrder.status === 'cancelled'
                      ? 'border-rose-500'
                      : 'border-slate-900'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-sm font-extrabold text-slate-900">
                        {activeOrder.trackingNumber}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider ${
                          activeOrder.status === 'verified'
                            ? 'bg-emerald-100 text-emerald-800'
                            : activeOrder.status === 'cancelled'
                              ? 'bg-rose-100 text-rose-800'
                              : 'bg-amber-100 text-amber-800'
                        }`}
                      >
                        {activeOrder.status === 'verified'
                          ? 'Terverifikasi Admin'
                          : activeOrder.status === 'cancelled'
                            ? 'Dibatalkan Pembeli'
                            : 'Menunggu Scan Produk'}
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 mt-1">
                      {PLATFORM_LABEL[activeOrder.platform]} • {activeOrder.expedisi} • Pembeli:{' '}
                      <strong className="text-slate-800">{activeOrder.buyerName}</strong> • Order:{' '}
                      <span className="font-mono">{activeOrder.orderId}</span>
                    </div>
                  </div>

                  {activeOrder.status === 'pending' && (
                    <button
                      type="button"
                      onClick={() => setOverrideOpen((v) => !v)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 text-[11px] font-semibold text-slate-700 cursor-pointer"
                    >
                      <ShieldAlert className="w-3.5 h-3.5 text-amber-600" />
                      <span>Konfirmasi Manual Supervisor</span>
                    </button>
                  )}
                </div>

                {/* Input Scan Produk */}
                {activeOrder.status === 'pending' && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      scanProductBarcode(productInput);
                    }}
                    className="space-y-2.5"
                  >
                    <label className="block text-xs font-bold text-slate-800">
                      2. Scan Barcode Fisik Produk (1 per 1)
                    </label>
                    <div className="flex gap-2">
                      <input
                        ref={productRef}
                        type="text"
                        value={productInput}
                        onChange={(e) => setProductInput(e.target.value)}
                        placeholder="Scan barcode botol parfum atau ketik SKU..."
                        className="flex-1 h-12 px-4 rounded-xl border border-slate-300 bg-slate-50 font-mono text-sm font-semibold text-slate-900 focus:outline-none focus:bg-white focus:border-slate-900"
                      />
                      <button
                        type="submit"
                        className="px-5 h-12 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer shrink-0"
                      >
                        Verifikasi Item
                      </button>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className="text-slate-400">Simulasi scan botol:</span>
                      {state.products.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          onClick={() => scanProductBarcode(p.barcode)}
                          className="px-2 py-1 rounded-md border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 font-medium cursor-pointer"
                        >
                          {p.name} (<span className="font-mono">{p.barcode}</span>)
                        </button>
                      ))}
                    </div>
                  </form>
                )}

                {/* Panel Override Supervisor */}
                {overrideOpen && activeOrder.status === 'pending' && (
                  <div className="p-4 rounded-xl border border-amber-200 bg-amber-50/70 space-y-2.5 text-xs">
                    <div className="font-bold text-amber-900">
                      Konfirmasi Manual Supervisor (Khusus Label Barcode Rusak / Buram)
                    </div>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={overrideReason}
                        onChange={(e) => setOverrideReason(e.target.value)}
                        placeholder="Alasan wajib (contoh: barcode botol lecet, fisik sudah dicek supervisor)"
                        className="flex-1 px-3 py-2 rounded-lg border border-amber-300 bg-white text-slate-900"
                      />
                      <button
                        type="button"
                        disabled={!overrideReason.trim()}
                        onClick={() => completeOrder(activeOrder, true, overrideReason.trim())}
                        className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-40 text-white font-bold cursor-pointer"
                      >
                        Sahkan Manual
                      </button>
                    </div>
                  </div>
                )}

                {/* Checklist Item Pesanan */}
                <div className="space-y-2.5">
                  <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
                    Checklist Isi Paket ({activeOrder.items.length} Varian)
                  </div>
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                    {activeOrder.items.map((it) => {
                      const done = it.scannedQty >= it.requiredQty;
                      const pct = Math.min(100, Math.round((it.scannedQty / it.requiredQty) * 100));
                      return (
                        <div
                          key={it.id}
                          className={`p-4 flex flex-wrap items-center justify-between gap-4 ${
                            done ? 'bg-emerald-50/50' : 'bg-white'
                          }`}
                        >
                          <div className="space-y-0.5">
                            <div className="text-sm font-bold text-slate-900">{it.productName}</div>
                            <div className="text-[11px] text-slate-500 font-mono">
                              SKU: {it.sku} • Barcode: {it.barcode}
                            </div>
                          </div>
                          <div className="flex items-center gap-4">
                            <div className="w-28">
                              <div className="h-2 rounded-full bg-slate-200 overflow-hidden">
                                <div
                                  className={`h-full transition-all ${done ? 'bg-emerald-600' : 'bg-slate-900'}`}
                                  style={{ width: `${pct}%` }}
                                />
                              </div>
                            </div>
                            <div
                              className={`px-3 py-1 rounded-lg font-mono text-sm font-extrabold tabular ${
                                done
                                  ? 'bg-emerald-600 text-white'
                                  : 'bg-slate-100 text-slate-900 border border-slate-200'
                              }`}
                            >
                              {it.scannedQty} / {it.requiredQty}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </section>
            )}
          </div>
        )}

        {/* TAB 2: STOK PARFUM JADI */}
        {activeTab === 'stock' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7 space-y-4">
              <section className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-4">
                <h2 className="text-sm font-bold text-slate-900">Master Stok Fisik Parfum Jadi &amp; Barcode</h2>
                <form onSubmit={handleAddProduct} className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  <input
                    type="text"
                    required
                    value={newSku}
                    onChange={(e) => setNewSku(e.target.value)}
                    placeholder="SKU (SP-PRO-50)"
                    className="px-3 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                  <input
                    type="text"
                    required
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="Nama Produk Jadi"
                    className="px-3 py-2 rounded-lg border border-slate-200"
                  />
                  <input
                    type="text"
                    required
                    value={newBarcode}
                    onChange={(e) => setNewBarcode(e.target.value)}
                    placeholder="Barcode Botol"
                    className="px-3 py-2 rounded-lg border border-slate-200 font-mono"
                  />
                  <div className="flex gap-1.5">
                    <input
                      type="number"
                      min="0"
                      required
                      value={newStock}
                      onChange={(e) => setNewStock(e.target.value)}
                      className="w-20 px-2.5 py-2 rounded-lg border border-slate-200 tabular font-semibold"
                    />
                    <button
                      type="submit"
                      className="flex-1 inline-flex items-center justify-center gap-1 px-3 py-2 rounded-lg bg-slate-900 text-white font-bold cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Tambah</span>
                    </button>
                  </div>
                </form>

                <div className="border border-slate-200 rounded-xl overflow-hidden">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500">
                        <th className="py-2.5 px-3.5">Produk &amp; SKU</th>
                        <th className="py-2.5 px-3.5">Barcode Fisik</th>
                        <th className="py-2.5 px-3.5 text-right">Stok Fisik</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {state.products.map((p) => (
                        <tr key={p.id} className="hover:bg-slate-50/70">
                          <td className="py-3 px-3.5">
                            <div className="font-bold text-slate-900">{p.name}</div>
                            <div className="text-[11px] text-slate-500 font-mono">{p.sku}</div>
                          </td>
                          <td className="py-3 px-3.5 font-mono text-slate-700">{p.barcode}</td>
                          <td className="py-3 px-3.5 text-right">
                            <span className="inline-block px-2.5 py-1 rounded-md bg-slate-100 border border-slate-200 font-mono font-bold text-slate-900 tabular">
                              {p.stock}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>

            <div className="lg:col-span-5">
              <section className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-3">
                <div>
                  <h2 className="text-sm font-bold text-slate-900">Log Mutasi Keluar Otomatis</h2>
                  <p className="text-[11px] text-slate-500">
                    Tercatat otomatis setiap kali pesanan lolos verifikasi Divisi Admin.
                  </p>
                </div>
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl max-h-[420px] overflow-y-auto">
                  {state.mutations.map((m) => (
                    <div key={m.id} className="p-3.5 text-xs space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-bold text-slate-900">{m.productName}</span>
                        <span className="px-2 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 font-mono font-bold tabular">
                          -{m.quantity}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500 font-mono">
                        Resi: {m.referenceTracking || '-'} • Oleh: {m.adminName}
                      </div>
                      <div className="text-[10px] text-slate-400">
                        {m.note} • {m.createdAt}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            </div>
          </div>
        )}

        {/* TAB 3: RIWAYAT & AUDIT */}
        {activeTab === 'audit' && (
          <section className="bg-white border border-slate-200 rounded-2xl p-5 shadow-xs space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs">
                {(['all', 'pending', 'verified', 'cancelled'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setAuditFilter(st)}
                    className={`px-3 py-1.5 rounded-lg font-semibold cursor-pointer ${
                      auditFilter === st
                        ? 'bg-slate-900 text-white'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {st === 'all'
                      ? 'Semua'
                      : st === 'pending'
                        ? 'Menunggu'
                        : st === 'verified'
                          ? 'Terverifikasi'
                          : 'Dibatalkan'}
                  </button>
                ))}
              </div>
              <div className="flex items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={auditSearch}
                    onChange={(e) => setAuditSearch(e.target.value)}
                    placeholder="Cari resi / pembeli / admin..."
                    className="pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 text-xs w-56"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleExportCsv}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-xs font-semibold text-slate-800 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Ekspor CSV</span>
                </button>
              </div>
            </div>

            <div className="border border-slate-200 rounded-xl overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500">
                    <th className="py-3 px-3.5">No. Resi &amp; Order</th>
                    <th className="py-3 px-3.5">Platform / Ekspedisi</th>
                    <th className="py-3 px-3.5">Isi Paket</th>
                    <th className="py-3 px-3.5">Status</th>
                    <th className="py-3 px-3.5">Admin &amp; Waktu</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredOrders.map((o) => (
                    <tr key={o.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-3.5">
                        <div className="font-mono font-bold text-slate-900">{o.trackingNumber}</div>
                        <div className="text-[11px] text-slate-500">{o.buyerName}</div>
                      </td>
                      <td className="py-3 px-3.5 text-slate-700">
                        <div>{PLATFORM_LABEL[o.platform]}</div>
                        <div className="text-[11px] text-slate-500">{o.expedisi}</div>
                      </td>
                      <td className="py-3 px-3.5 text-slate-700">
                        {o.items.map((it) => (
                          <div key={it.id} className="tabular">
                            {it.productName} ({it.scannedQty}/{it.requiredQty})
                          </div>
                        ))}
                      </td>
                      <td className="py-3 px-3.5">
                        <span
                          className={`inline-block px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                            o.status === 'verified'
                              ? 'bg-emerald-100 text-emerald-800'
                              : o.status === 'cancelled'
                                ? 'bg-rose-100 text-rose-800'
                                : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {o.status}
                        </span>
                      </td>
                      <td className="py-3 px-3.5 text-slate-600">
                        <div className="font-semibold text-slate-800">{o.verifiedBy || '-'}</div>
                        <div className="text-[11px] text-slate-400">{o.verifiedAt || '-'}</div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
