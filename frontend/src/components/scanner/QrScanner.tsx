'use client';

import React, { useState, useRef, useCallback, useEffect } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { QrCode } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import {
    SUPPORTED_BARCODE_FORMATS,
    checkCameraSupport,
    getCameraErrorMessage,
    startHtml5QrcodeSafely,
} from '@/lib/utils/camera';

interface QrScannerProps {
    onScanned: (value: string) => void;
    mode?: 'attendance' | 'actions';
    keepOpen?: boolean;
    autoStart?: boolean;
}

export function QrScanner({ onScanned, mode = 'actions', keepOpen = false, autoStart = false }: QrScannerProps) {
    const [active, setActive] = useState(false);
    const [manualInput, setManualInput] = useState('');
    const scannerRef = useRef<Html5Qrcode | null>(null);
    const scannedRef = useRef(false);
    const lastScannedCodeRef = useRef<string | null>(null);

    const isContinuous = keepOpen || mode === 'attendance';
    const scannerId = `qr-reader-${mode}`;

    const stopScanner = useCallback(async () => {
        if (scannerRef.current) {
            const current = scannerRef.current;
            scannerRef.current = null;
            try {
                await current.stop();
            } catch { /* ignore */ }
            try {
                current.clear();
            } catch { /* ignore */ }
        }
        const el = typeof document !== 'undefined' ? document.getElementById(scannerId) : null;
        if (el) {
            el.style.minHeight = '';
            el.style.height = '';
        }
        setActive(false);
    }, [scannerId]);

    const startScanner = useCallback(async (isAutoStart = false) => {
        if (scannerRef.current) return;

        const support = checkCameraSupport();
        if (!support.supported) {
            if (!isAutoStart) {
                toast.error(support.reason || 'الكاميرا غير مدعومة على هذا المتصفح');
            }
            return;
        }

        // Synchronously give the container non-zero height before Html5Qrcode reads clientWidth/Height
        // without using setTimeout (which breaks iOS Safari user-gesture activation).
        const el = typeof document !== 'undefined' ? document.getElementById(scannerId) : null;
        if (el) {
            el.style.minHeight = '260px';
            el.style.height = 'auto';
        }

        try {
            const scanner = new Html5Qrcode(scannerId, {
                formatsToSupport: SUPPORTED_BARCODE_FORMATS,
                experimentalFeatures: {
                    useBarCodeDetectorIfSupported: true,
                },
                verbose: false,
            });
            scannerRef.current = scanner;
            scannedRef.current = false;
            setActive(true);

            await startHtml5QrcodeSafely(
                scanner,
                (decoded) => {
                    const cleanDecoded = (decoded || '').replace(/^\*+|\*+$/g, '').trim();
                    if (!cleanDecoded) return;
                    if (scannedRef.current) return;
                    if (isContinuous && lastScannedCodeRef.current === cleanDecoded) return;

                    scannedRef.current = true;
                    lastScannedCodeRef.current = cleanDecoded;

                    if (typeof navigator !== 'undefined' && navigator.vibrate) {
                        try { navigator.vibrate(60); } catch {}
                    }

                    if (isContinuous) {
                        setTimeout(() => {
                            scannedRef.current = false;
                            lastScannedCodeRef.current = null;
                        }, 2000);
                        onScanned(cleanDecoded);
                    } else {
                        stopScanner();
                        onScanned(cleanDecoded);
                    }
                },
                15
            );
        } catch (err) {
            await stopScanner();
            if (!isAutoStart) {
                toast.error(getCameraErrorMessage(err));
            }
        }
    }, [isContinuous, onScanned, scannerId, stopScanner]);

    useEffect(() => {
        if (autoStart) {
            startScanner(true);
        }
    }, [autoStart, startScanner]);

    useEffect(() => () => { stopScanner(); }, [stopScanner]);

    return (
        <div className="space-y-4 w-full max-w-full overflow-hidden">
            <style jsx>{`
                @keyframes laserSweep {
                    0% { top: 8%; opacity: 0.6; }
                    50% { top: 90%; opacity: 1; }
                    100% { top: 8%; opacity: 0.6; }
                }
                .scanner-laser {
                    animation: laserSweep 2s ease-in-out infinite;
                }
            `}</style>
            <div className="relative w-full max-w-full rounded-2xl overflow-hidden bg-gray-950">
                <div
                    id={scannerId}
                    className={cn(
                        'w-full max-w-full transition-all',
                        '[&_video]:!w-full [&_video]:!h-full [&_video]:!object-cover [&_video]:!max-w-full',
                        '[&_div]:!max-w-full [&_canvas]:!max-w-full',
                        active ? 'aspect-[4/3] sm:aspect-video w-full' : 'h-0 border-none'
                    )}
                />

                {/* Scan box spanning the entire camera frame with full-width sweep */}
                {active && (
                    <div className="absolute inset-2 sm:inset-3 pointer-events-none rounded-xl border border-emerald-400/50 overflow-hidden">
                        {/* Animated Laser Scanning Line */}
                        <div className="scanner-laser absolute inset-x-0 h-0.5 bg-gradient-to-r from-transparent via-emerald-400 to-transparent shadow-[0_0_10px_rgba(52,211,153,1)]" />
                        {/* Corner brackets right at the borders of the camera box */}
                        <div className="absolute top-0 left-0 w-5 h-5 border-t-2 border-l-2 border-emerald-400 rounded-tl-lg" />
                        <div className="absolute top-0 right-0 w-5 h-5 border-t-2 border-r-2 border-emerald-400 rounded-tr-lg" />
                        <div className="absolute bottom-0 left-0 w-5 h-5 border-b-2 border-l-2 border-emerald-400 rounded-bl-lg" />
                        <div className="absolute bottom-0 right-0 w-5 h-5 border-b-2 border-r-2 border-emerald-400 rounded-br-lg" />
                    </div>
                )}
            </div>

            {active ? (
                <button
                    type="button"
                    onClick={stopScanner}
                    className="w-full py-2 text-sm text-gray-500 hover:text-red-500 transition-colors font-semibold cursor-pointer"
                >
                    إيقاف الكاميرا
                </button>
            ) : (
                <button
                    type="button"
                    onClick={() => startScanner(false)}
                    className="w-full flex flex-col items-center justify-center gap-3 p-10 rounded-2xl bg-gradient-to-br from-primary/5 to-primary/10 border-2 border-dashed border-primary/30 hover:border-primary/60 transition-all group cursor-pointer"
                >
                    <div className="w-16 h-16 rounded-full bg-primary/10 flex items-center justify-center group-hover:scale-110 transition-transform">
                        <QrCode className="h-8 w-8 text-primary" />
                    </div>
                    <span className="text-sm font-semibold text-primary">
                        {mode === 'attendance' ? 'اضغط لمسح كارت الحضور' : 'اضغط لمسح الكارت'}
                    </span>
                    <span className="text-xs text-gray-400">يدعم QR Code والباركود الخطي</span>
                </button>
            )}

            {/* Manual input fallback */}
            <div className="flex items-center gap-2 w-full">
                <Input
                    placeholder="أو أدخل رقم الكارت / الكود يدوياً..."
                    value={manualInput}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => setManualInput(e.target.value)}
                    onKeyDown={(e: React.KeyboardEvent<HTMLInputElement>) => {
                        if (e.key === 'Enter' && manualInput.trim()) {
                            onScanned(manualInput.trim());
                            setManualInput('');
                        }
                    }}
                    className="flex-1 min-w-0 text-xs sm:text-sm bg-gray-50 h-10 rounded-xl"
                />
                <Button
                    onClick={() => {
                        if (manualInput.trim()) {
                            onScanned(manualInput.trim());
                            setManualInput('');
                        }
                    }}
                    disabled={!manualInput.trim()}
                    size="sm"
                    className="shrink-0 h-10 px-4 rounded-xl"
                >
                    بحث
                </Button>
            </div>
        </div>
    );
}
