import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';

export const SUPPORTED_BARCODE_FORMATS: Html5QrcodeSupportedFormats[] = [
    Html5QrcodeSupportedFormats.QR_CODE,
    Html5QrcodeSupportedFormats.CODE_39,
    Html5QrcodeSupportedFormats.CODE_128,
    Html5QrcodeSupportedFormats.EAN_13,
    Html5QrcodeSupportedFormats.EAN_8,
    Html5QrcodeSupportedFormats.UPC_A,
    Html5QrcodeSupportedFormats.UPC_E,
    Html5QrcodeSupportedFormats.CODE_93,
    Html5QrcodeSupportedFormats.CODABAR,
    Html5QrcodeSupportedFormats.ITF,
];

export function checkCameraSupport(): { supported: boolean; reason?: string } {
    if (typeof window === 'undefined') {
        return { supported: false, reason: 'الكاميرا غير متاحة في هذه البيئة.' };
    }

    if (!window.isSecureContext) {
        return {
            supported: false,
            reason: 'تشغيل الكاميرا على الآيفون يتطلب اتصال آمن (HTTPS).',
        };
    }

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        return {
            supported: false,
            reason: 'المتصفح الحالي لا يدعم تشغيل الكاميرا. برجاء فتح الرابط في متصفح Safari مباشرة (وليس من داخل واتساب أو فيسبوك).',
        };
    }

    return { supported: true };
}

function isPermissionError(err: unknown): boolean {
    const e = err as { name?: string; message?: string } | string | null;
    const name = typeof e === 'object' && e !== null ? e.name || '' : '';
    const msg = typeof e === 'string' ? e : (typeof e === 'object' && e !== null ? e.message || '' : '');
    const combined = `${name} ${msg}`.toLowerCase();
    return (
        combined.includes('notallowederror') ||
        combined.includes('permissiondeniederror') ||
        combined.includes('permission') ||
        combined.includes('denied')
    );
}

export function getCameraErrorMessage(err: unknown): string {
    const e = err as { name?: string; message?: string } | string | null;
    const name = typeof e === 'object' && e !== null ? e.name || '' : '';
    const msg = typeof e === 'string' ? e : (typeof e === 'object' && e !== null ? e.message || '' : '');
    const combined = `${name} ${msg}`.toLowerCase();

    if (isPermissionError(err)) {
        return 'لم يتم منح صلاحية الكاميرا. على الآيفون تأكد من تفعيل الكاميرا من: الإعدادات > Safari > الكاميرا، ثم أعد المحاولة.';
    }
    if (combined.includes('notfounderror') || combined.includes('devicesnotfound')) {
        return 'لم يتم العثور على كاميرا متاحة على هذا الجهاز.';
    }
    if (combined.includes('notreadableerror') || combined.includes('trackstart')) {
        return 'الكاميرا قيد الاستخدام في تطبيق أو تبويب آخر. أغلقه وحاول مرة أخرى.';
    }
    if (combined.includes('overconstrainederror')) {
        return 'تعذر ضبط إعدادات الكاميرا على هذا الجهاز. حاول مرة أخرى.';
    }

    return 'تعذر تشغيل الكاميرا — تأكد من فتح الموقع عبر متصفح Safari ومنح إذن الكاميرا.';
}

/**
 * Starts Html5Qrcode with iOS Safari-safe constraints:
 * - Avoids unsupported `focusMode` and strict `min` width/height constraints that cause OverconstrainedError on iOS.
 * - Falls back to enumerating cameras or front camera if `{ facingMode: 'environment' }` fails.
 */
export async function startHtml5QrcodeSafely(
    scanner: Html5Qrcode,
    onSuccess: (decodedText: string) => void,
    fps = 15
): Promise<void> {
    const config = { fps };

    try {
        await scanner.start({ facingMode: 'environment' }, config, onSuccess, () => {});
        return;
    } catch (firstErr) {
        if (isPermissionError(firstErr)) {
            throw firstErr;
        }

        // Fallback 1: pick a specific camera deviceId (prefer rear camera)
        try {
            const cameras = await Html5Qrcode.getCameras();
            if (cameras && cameras.length > 0) {
                const rearCamera =
                    cameras.find((c) => /back|rear|environment/i.test(c.label)) ||
                    cameras[cameras.length - 1];
                await scanner.start(rearCamera.id, config, onSuccess, () => {});
                return;
            }
        } catch (secondErr) {
            if (isPermissionError(secondErr)) {
                throw secondErr;
            }
        }

        // Fallback 2: front/user camera (e.g., laptops or iPads without rear camera)
        await scanner.start({ facingMode: 'user' }, config, onSuccess, () => {});
    }
}
