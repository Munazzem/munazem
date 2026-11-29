'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { WifiOff, CloudUpload, AlertTriangle, RefreshCw } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useOfflineSyncStore } from '@/lib/store/offline-sync.store';

export function OfflineIndicator() {
  const [isOffline, setIsOffline] = useState(false);
  const [showOnlineToast, setShowOnlineToast] = useState(false);
  const pendingCount = useOfflineSyncStore((s) => s.pendingCount);
  const failedCount = useOfflineSyncStore((s) => s.failedCount);
  const isSyncing = useOfflineSyncStore((s) => s.isSyncing);
  const forceOfflineMode = useOfflineSyncStore((s) => s.forceOfflineMode);
  const setForceOfflineMode = useOfflineSyncStore((s) => s.setForceOfflineMode);
  const triggerFullSync = useOfflineSyncStore((s) => s.triggerFullSync);

  useEffect(() => {
    let hideTimer: ReturnType<typeof setTimeout> | null = null;
    const handleOnline = () => {
      setIsOffline(false);
      setShowOnlineToast(true);
      if (hideTimer) clearTimeout(hideTimer);
      hideTimer = setTimeout(() => setShowOnlineToast(false), 4000);
    };
    const handleOffline = () => {
      setIsOffline(true);
      setShowOnlineToast(false);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setIsOffline(true);
    }

    return () => {
      if (hideTimer) clearTimeout(hideTimer);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const effectivelyOffline = isOffline || forceOfflineMode;

  if (!effectivelyOffline && !showOnlineToast && pendingCount === 0 && failedCount === 0) {
    return null;
  }

  return (
    <div
      className={cn(
        'fixed bottom-4 left-4 z-[9999] flex items-center gap-3 px-4 py-3 rounded-2xl shadow-2xl border transition-all duration-300',
        effectivelyOffline
          ? 'bg-slate-900/95 border-amber-500/40 text-white backdrop-blur-md'
          : failedCount > 0 && pendingCount === 0
          ? 'bg-rose-950/95 border-rose-500/40 text-white backdrop-blur-md'
          : 'bg-emerald-600 border-emerald-500 text-white'
      )}
      dir="rtl"
    >
      {effectivelyOffline ? (
        <>
          <div className="p-2 rounded-xl bg-amber-500/20 text-amber-400">
            <WifiOff className="h-5 w-5 animate-pulse" />
          </div>
          <div className="flex flex-col gap-0.5">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs sm:text-sm font-bold">
                {forceOfflineMode ? 'الوضع المحلي اليدوي نشط (أوفلاين)' : 'وضع العمل بدون إنترنت (أوفلاين)'}
              </span>
              {pendingCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-amber-500/30 text-amber-200 font-mono text-[10px] font-bold border border-amber-500/40">
                  {pendingCount} معلق
                </span>
              )}
              {failedCount > 0 && (
                <span className="px-1.5 py-0.5 rounded-full bg-rose-500/30 text-rose-200 font-mono text-[10px] font-bold border border-rose-500/40">
                  {failedCount} يحتاج مراجعة
                </span>
              )}
            </div>
            <div className="flex items-center gap-2 text-[10px] text-gray-300">
              <span>البيانات محفوظة محلياً.</span>
              <Link href="/~offline" className="underline font-bold text-amber-300 hover:text-white transition-colors">
                لوحة الأوفلاين
              </Link>
              {forceOfflineMode && (
                <button
                  onClick={() => setForceOfflineMode(false)}
                  className="underline font-bold text-emerald-300 hover:text-white transition-colors"
                >
                  إيقاف الوضع اليدوي
                </button>
              )}
            </div>
          </div>
        </>
      ) : failedCount > 0 && pendingCount === 0 ? (
        <>
          <div className="p-2 rounded-xl bg-rose-500/20 text-rose-300">
            <AlertTriangle className="h-5 w-5" />
          </div>
          <div className="flex flex-col">
            <span className="text-xs sm:text-sm font-bold">{failedCount} عملية تحتاج مراجعة</span>
            <Link href="/~offline" className="text-[10px] underline text-rose-200 hover:text-white">
              فتح لوحة الأوفلاين للمراجعة وإعادة المحاولة
            </Link>
          </div>
        </>
      ) : (
        <>
          <div className="p-2 rounded-xl bg-white/20 text-white">
            <CloudUpload className={cn('h-5 w-5', isSyncing && 'animate-bounce')} />
          </div>
          <div className="flex flex-col">
            <div className="flex items-center gap-2">
              <span className="text-xs sm:text-sm font-bold">
                {pendingCount > 0 ? `جاري مزامنة ${pendingCount} عملية معلقة...` : 'عادت الخدمة!'}
              </span>
              {pendingCount > 0 && !isSyncing && (
                <button
                  onClick={triggerFullSync}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-white/20 hover:bg-white/30 text-[10px] font-bold"
                >
                  <RefreshCw className="h-3 w-3" />
                  مزامنة الآن
                </button>
              )}
            </div>
            <Link href="/~offline" className="text-[10px] opacity-90 underline">
              عرض تفاصيل المزامنة
            </Link>
          </div>
        </>
      )}
    </div>
  );
}
