'use client';

import MobileAppSettings from '../settings/MobileAppSettings';
import { Smartphone } from 'lucide-react';

export default function AdminMobileAppPage() {
  return (
    <div className="space-y-6 p-4 sm:p-6 max-w-5xl mx-auto" dir="rtl">
      <div className="flex items-center gap-3">
        <div className="h-11 w-11 rounded-2xl bg-primary/10 text-primary flex items-center justify-center">
          <Smartphone className="h-6 w-6" />
        </div>
        <div>
          <h1 className="text-2xl font-bold text-gray-900">إصدار تطبيق الموبايل والتحديث الإجباري</h1>
          <p className="text-sm text-gray-500">
            التحكم في الحد الأدنى للإصدار، رسالة التحديث الإجباري، وروابط Android و iOS
          </p>
        </div>
      </div>

      <MobileAppSettings />
    </div>
  );
}
