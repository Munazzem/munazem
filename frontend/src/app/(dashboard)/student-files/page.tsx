'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuthStore } from '@/lib/store/auth.store';
import StudentMessagesTab from '@/components/messages/StudentMessagesTab';
import { FolderUp } from 'lucide-react';

export default function StudentFilesPage() {
  const user = useAuthStore((s) => s.user);
  const router = useRouter();
  const isAllowed =
    user?.role === 'teacher' && Boolean((user as any)?.features?.studentFilesEnabled);

  useEffect(() => {
    if (user && !isAllowed) {
      router.replace('/dashboard');
    }
  }, [user, isAllowed, router]);

  if (!isAllowed) {
    return null;
  }

  return (
    <div className="p-4 sm:p-6 max-w-6xl mx-auto space-y-6" dir="rtl">
      <div className="flex items-center gap-3">
        <div className="h-11 w-11 rounded-2xl bg-primary/10 text-primary flex items-center justify-center">
          <FolderUp className="h-6 w-6" />
        </div>
        <div>
          <h1 className="text-2xl font-bold text-gray-900">ملفات ورسائل الطلاب</h1>
          <p className="text-sm text-gray-500">
            رفع ملفات PDF والصور والتسجيلات الصوتية والرسائل للطلاب فقط (منفصلة تماماً عن أولياء الأمور)
          </p>
        </div>
      </div>

      <StudentMessagesTab />
    </div>
  );
}
