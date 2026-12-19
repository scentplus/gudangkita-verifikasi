import React, { useState } from 'react';
import { Warehouse, Eye, EyeOff, Lock, User as UserIcon, AlertCircle } from 'lucide-react';

export interface AuthSession {
  username: string;
  loggedInAt: number;
  lastActiveAt: number;
}

const AUTH_STORAGE_KEY = 'gudangkita_verifikasi_auth_v1';
export const SESSION_TIMEOUT_MS = 15 * 60 * 1000;

const EXPECTED_USER = (import.meta.env.VITE_ADMIN_USERNAME as string | undefined)?.trim() || 'admin';
const EXPECTED_PASS = (import.meta.env.VITE_ADMIN_PASSWORD as string | undefined) || 'Gudangkita2026';

export function loadAuthSession(): AuthSession | null {
  try {
    const raw = localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AuthSession>;
    if (typeof parsed.username !== 'string' || !parsed.username.trim()) return null;

    const now = Date.now();
    const loggedInAt = typeof parsed.loggedInAt === 'number' ? parsed.loggedInAt : now;
    const lastActiveAt = typeof parsed.lastActiveAt === 'number' ? parsed.lastActiveAt : loggedInAt;

    if (now - lastActiveAt > SESSION_TIMEOUT_MS) {
      localStorage.removeItem(AUTH_STORAGE_KEY);
      return null;
    }

    return { username: parsed.username, loggedInAt, lastActiveAt };
  } catch {
    return null;
  }
}

export function saveAuthSession(session: AuthSession): void {
  try {
    localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(session));
  } catch {
    // ignore
  }
}

export function touchAuthSession(): AuthSession | null {
  const session = loadAuthSession();
  if (!session) return null;
  const updated: AuthSession = { ...session, lastActiveAt: Date.now() };
  saveAuthSession(updated);
  return updated;
}

export function clearAuthSession(): void {
  try {
    localStorage.removeItem(AUTH_STORAGE_KEY);
  } catch {
    // ignore
  }
}

interface LoginPageProps {
  onLoginSuccess: (session: AuthSession) => void;
}

export const LoginPage: React.FC<LoginPageProps> = ({ onLoginSuccess }) => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const u = username.trim();
    if (!u || !password) {
      setError('Username dan password wajib diisi.');
      return;
    }
    if (u.toLowerCase() !== EXPECTED_USER.toLowerCase() || password !== EXPECTED_PASS) {
      setError('Username atau password salah. Silakan periksa kembali.');
      return;
    }
    const now = Date.now();
    const session: AuthSession = { username: u, loggedInAt: now, lastActiveAt: now };
    saveAuthSession(session);
    onLoginSuccess(session);
  };

  return (
    <div className="min-h-screen bg-slate-50 flex items-center justify-center p-4">
      <div className="w-full max-w-sm bg-white border border-slate-200 rounded-2xl p-7 shadow-xs space-y-6">
        <div className="text-center space-y-2.5">
          <div className="mx-auto w-12 h-12 rounded-2xl bg-slate-900 text-white flex items-center justify-center">
            <Warehouse className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-xl font-extrabold tracking-tight text-slate-900">
              GudangKita Verifikasi
            </h1>
            <p className="text-xs text-slate-500 mt-1">
              Masuk dengan akun Divisi Admin untuk memulai scan verifikasi pesanan.
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 text-xs">
          <div>
            <label htmlFor="gk-username" className="block font-semibold text-slate-700 mb-1.5">
              Username
            </label>
            <div className="relative">
              <UserIcon className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="gk-username"
                type="text"
                autoComplete="username"
                autoFocus
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Masukkan username"
                className="w-full h-11 pl-10 pr-3.5 rounded-xl border border-slate-300 bg-slate-50 text-slate-900 font-medium focus:outline-none focus:bg-white focus:border-slate-900"
              />
            </div>
          </div>

          <div>
            <label htmlFor="gk-password" className="block font-semibold text-slate-700 mb-1.5">
              Password
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="gk-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Masukkan password"
                className="w-full h-11 pl-10 pr-10 rounded-xl border border-slate-300 bg-slate-50 text-slate-900 font-medium focus:outline-none focus:bg-white focus:border-slate-900"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Sembunyikan password' : 'Tampilkan password'}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {error && (
            <div className="p-3 rounded-xl border border-rose-200 bg-rose-50 text-rose-700 font-medium flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            className="w-full h-11 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs transition-colors cursor-pointer"
          >
            Masuk ke Sistem
          </button>
        </form>

        <div className="pt-3 border-t border-slate-100 text-center text-[11px] text-slate-400">
          Sesi otomatis keluar jika tidak aktif selama 15 menit.
        </div>
      </div>
    </div>
  );
};
