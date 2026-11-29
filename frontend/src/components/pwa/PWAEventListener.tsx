'use client';

import { useEffect } from 'react';
import { useUIStore } from '@/lib/store/ui.store';

export function PWAEventListener() {
    const setDeferredPrompt = useUIStore((state) => state.setDeferredPrompt);

    useEffect(() => {
        // 1. In development, unregister any stale Service Worker and clear caches so HMR/edits always appear immediately
        if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
            if (process.env.NODE_ENV === 'development') {
                navigator.serviceWorker.getRegistrations().then((regs) => {
                    regs.forEach((r) => r.unregister());
                }).catch(() => {});
                if ('caches' in window) {
                    caches.keys().then((keys) => {
                        keys.forEach((k) => caches.delete(k));
                    }).catch(() => {});
                }
            } else {
                // Production: Register Service Worker explicitly (ensures SW works on both Turbopack & Webpack builds)
                navigator.serviceWorker
                    .register('/sw.js', { scope: '/' })
                    .then((registration) => {
                        if (registration.waiting) {
                            registration.waiting.postMessage({ type: 'SKIP_WAITING' });
                        }
                        registration.addEventListener('updatefound', () => {
                            const newWorker = registration.installing;
                            if (newWorker) {
                                newWorker.addEventListener('statechange', () => {
                                    if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
                                        newWorker.postMessage({ type: 'SKIP_WAITING' });
                                    }
                                });
                            }
                        });
                    })
                    .catch((err) => {
                        console.warn('[PWA] Service Worker registration warning:', err);
                    });
            }
        }

        // 2. Request Persistent Storage on mobile so OS never evicts IndexedDB or CacheStorage
        if (typeof navigator !== 'undefined' && navigator.storage && navigator.storage.persist) {
            navigator.storage.persist().catch(() => {});
        }

        const handleBeforeInstallPrompt = (e: any) => {
            // Prevent the mini-infobar from appearing on mobile
            e.preventDefault();
            // Stash the event so it can be triggered later.
            setDeferredPrompt(e);
            console.log('👍 beforeinstallprompt event was fired.');
        };

        window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);

        // Optional: Listen for app installed event
        const handleAppInstalled = () => {
            setDeferredPrompt(null);
            console.log('👍 PWA was installed');
        };
        window.addEventListener('appinstalled', handleAppInstalled);

        return () => {
            window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
            window.removeEventListener('appinstalled', handleAppInstalled);
        };
    }, [setDeferredPrompt]);

    return null;
}
