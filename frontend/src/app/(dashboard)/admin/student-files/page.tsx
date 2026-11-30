'use client';

import StorageUsageSettings from '../settings/StorageUsageSettings';
import { FolderUp } from 'lucide-react';

export default function AdminStudentFilesPage() {
  return (
    <div className="space-y-6 p-4 sm:p-6 max-w-6xl mx-auto" dir="rtl">
      <div className="flex items-center gap-3">
        <div className="h-11 w-11 rounded-2xl bg-primary/10 text-primary flex items-center justify-center">
          <FolderUp className="h-6 w-6" />
        </div>
        <div>
          <h1 className="text-2xl font-bold text-gray-900">تفعيل رفع الملفات وتخزين الطلاب (R2)</h1>
          <p className="text-sm text-gray-500">
            تفعيل أو إيقاف ميزة رفع الـ PDF والصور والفويسات لكل مدرس ومتابعة استهلاك التخزين السحابي
          </p>
        </div>
      </div>

      <StorageUsageSettings />
    </div>
  );
}
