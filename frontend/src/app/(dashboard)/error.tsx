'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { WifiOff, AlertTriangle, RotateCw, ArrowRight } from 'lucide-react';

export default function DashboardError({
    error,
    reset,
}: {
    error: Error & { digest?: string };
    reset: () => void;
}) {
    const isOfflineChunkError =
        typeof navigator !== 'undefined' &&
        (!navigator.onLine ||
            /ChunkLoadError|Loading chunk|Failed to fetch dynamically imported module|Importing a module script failed/i.test(
                error?.message || ''
            ));

    useEffect(() => {
        console.error('[DashboardErrorBoundary]', error);
    }, [error]);

    return (
        <div
            className="min-h-[70vh] w-full flex flex-col items-center justify-center px-4 text-center"
            dir="rtl"
        >
            <div className="max-w-md w-full bg-white dark:bg-gray-900 border border-slate-200 dark:border-gray-800 rounded-3xl p-7 shadow-sm space-y-4">
                <div
                    className={`mx-auto w-14 h-14 rounded-2xl flex items-center justify-center ${
                        isOfflineChunkError
                            ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
                            : 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                    }`}
                >
                    {isOfflineChunkError ? (
                        <WifiOff className="w-7 h-7" />
                    ) : (
                        <AlertTriangle className="w-7 h-7" />
                    )}
                </div>

                <h2 className="text-xl font-black text-slate-900 dark:text-white">
                    {isOfflineChunkError
                        ? 'هذه الصفحة لم تكتمل ملفاتها قبل انقطاع الإنترنت'
                        : 'حدث خطأ غير متوقع'}
                </h2>

                <p className="text-sm text-slate-500 dark:text-gray-400 leading-relaxed">
                    {isOfflineChunkError
                        ? 'تم قطع الاتصال قبل اكتمال تحميل ملفات هذه الصفحة. يمكنك العودة للصفحة السابقة أو فتح لوحة الأوفلاين والعمل بشكل طبيعي.'
                        : 'نعتذر عن هذا الخطأ. يمكنك إعادة تحميل الصفحة أو العودة للرئيسية.'}
                </p>

                <div className="pt-2 flex flex-wrap items-center justify-center gap-2.5">
                    <button
                        onClick={() => (isOfflineChunkError ? window.history.back() : reset())}
                        className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-sm font-bold hover:opacity-90 transition-all"
                    >
                        {isOfflineChunkError ? (
                            <>
                                <ArrowRight className="w-4 h-4" />
                                الرجوع للصفحة السابقة
                            </>
                        ) : (
                            <>
                                <RotateCw className="w-4 h-4" />
                                إعادة التحميل
                            </>
                        )}
                    </button>

                    {isOfflineChunkError && (
                        <Link
                            href="/~offline"
                            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-slate-950 text-sm font-bold transition-all"
                        >
                            لوحة الأوفلاين
                        </Link>
                    )}
                </div>
            </div>
        </div>
    );
}
