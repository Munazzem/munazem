'use client';

import { useState, useRef, useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useAuthStore } from '@/lib/store/auth.store';
import { fetchGroups } from '@/lib/api/groups';
import {
  fetchTeacherMessages,
  fetchTeacherMessageAudience,
  createTeacherMessage,
  deleteTeacherMessage,
  presignTeacherUpload,
  uploadFileDirectToR2,
} from '@/lib/api/teacher-messages';
import { QK } from '@/lib/query-keys';
import { getAllowedGrades } from '@/lib/utils/grades';
import type {
  TeacherMessageTargetType,
  MessageAttachment,
  TeacherMessage,
} from '@/types/teacher-message.types';
import type { Group } from '@/types/group.types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { toast } from 'sonner';
import {
  Send,
  FileText,
  Image as ImageIcon,
  Mic,
  Square,
  Trash2,
  Loader2,
  Users,
  Eye,
  X,
  Paperclip,
} from 'lucide-react';

function generateRequestId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `req_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default function StudentMessagesTab() {
  const user = useAuthStore((s) => s.user);
  const queryClient = useQueryClient();

  const [targetType, setTargetType] = useState<TeacherMessageTargetType>('ALL');
  const [selectedGroupId, setSelectedGroupId] = useState<string>('');
  const [selectedGrade, setSelectedGrade] = useState<string>('');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [page, setPage] = useState(1);

  // Pending files before upload
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [imageFiles, setImageFiles] = useState<File[]>([]);
  const [voiceBlob, setVoiceBlob] = useState<{ blob: Blob; url: string; mime: string; durationSec: number } | null>(null);

  // Voice recording state
  const [isRecording, setIsRecording] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Upload progress state
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [isUploading, setIsUploading] = useState(false);

  const allowedGrades = useMemo(() => getAllowedGrades(user?.stages), [user?.stages]);

  const { data: groupsData } = useQuery({
    queryKey: QK.groups.all,
    queryFn: () => fetchGroups({ limit: 100 }),
  });
  const groups: Group[] = groupsData?.data || [];

  const { data: audiencePreview } = useQuery({
    queryKey: ['student-msg-audience', targetType, selectedGroupId, selectedGrade],
    queryFn: () =>
      fetchTeacherMessageAudience({
        audience: 'STUDENTS',
        targetType,
        ...(targetType === 'GROUP' ? { groupId: selectedGroupId } : {}),
        ...(targetType === 'GRADE' ? { gradeLevel: selectedGrade } : {}),
      }),
    enabled:
      targetType === 'ALL' ||
      (targetType === 'GROUP' && !!selectedGroupId) ||
      (targetType === 'GRADE' && !!selectedGrade),
  });

  const { data: historyData, isLoading: isLoadingHistory } = useQuery({
    queryKey: QK.teacherMessages.list({ page, limit: 15, audience: 'STUDENTS' }),
    queryFn: () => fetchTeacherMessages({ page, limit: 15, audience: 'STUDENTS' }),
  });

  const deleteMutation = useMutation({
    mutationFn: deleteTeacherMessage,
    onSuccess: () => {
      toast.success('تم حذف الرسالة وملفاتها بنجاح');
      queryClient.invalidateQueries({ queryKey: QK.teacherMessages.all });
    },
    onError: () => toast.error('فشل حذف الرسالة'),
  });

  // ── Voice Recorder Controls ─────────────────────────────────────────────────
  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const preferredMime = MediaRecorder.isTypeSupported('audio/mp4')
        ? 'audio/mp4'
        : MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
          ? 'audio/webm;codecs=opus'
          : 'audio/webm';

      const recorder = new MediaRecorder(stream, { mimeType: preferredMime });
      chunksRef.current = [];
      setRecordingSec(0);

      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        if (timerRef.current) clearInterval(timerRef.current);
        const finalMime = preferredMime.split(';')[0] || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type: finalMime });
        const url = URL.createObjectURL(blob);
        setVoiceBlob((prev) => {
          if (prev?.url) URL.revokeObjectURL(prev.url);
          return { blob, url, mime: finalMime, durationSec: recordingSec || 1 };
        });
        setIsRecording(false);
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setIsRecording(true);

      let sec = 0;
      timerRef.current = setInterval(() => {
        sec += 1;
        setRecordingSec(sec);
        if (sec >= 300) {
          // 5 minutes max
          recorder.stop();
        }
      }, 1000);
    } catch {
      toast.error('يرجى السماح بصلاحية الميكروفون لتسجيل رسالة صوتية');
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && isRecording) {
      mediaRecorderRef.current.stop();
    }
  };

  const handlePdfSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.type !== 'application/pdf') {
      toast.error('يرجى اختيار ملف PDF فقط');
      return;
    }
    if (file.size > 20 * 1024 * 1024) {
      toast.error('الحد الأقصى لحجم ملف PDF هو 20 ميجابايت');
      return;
    }
    setPdfFile(file);
    e.target.value = '';
  };

  const handleImagesSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    const valid = files.filter((f) => {
      if (!['image/jpeg', 'image/png', 'image/webp'].includes(f.type)) {
        toast.error(`صيغة غير مدعومة: ${f.name}`);
        return false;
      }
      if (f.size > 5 * 1024 * 1024) {
        toast.error(`الصورة تتجاوز 5 ميجابايت: ${f.name}`);
        return false;
      }
      return true;
    });
    setImageFiles((prev) => [...prev, ...valid].slice(0, 10));
    e.target.value = '';
  };

  // ── Submit Flow (Direct Upload to R2 -> Create Message) ────────────────────
  const handleSend = async () => {
    if (targetType === 'GROUP' && !selectedGroupId) {
      toast.error('يرجى اختيار المجموعة');
      return;
    }
    if (targetType === 'GRADE' && !selectedGrade) {
      toast.error('يرجى اختيار المرحلة الدراسية');
      return;
    }
    if (!body.trim() && !pdfFile && imageFiles.length === 0 && !voiceBlob) {
      toast.error('أدخل نصاً أو أرفق ملف PDF أو صورة أو رسالة صوتية');
      return;
    }

    setIsUploading(true);
    setUploadProgress(0);

    try {
      const uploadedAttachments: MessageAttachment[] = [];
      const queue: Array<{
        kind: 'PDF' | 'IMAGE' | 'AUDIO';
        blob: Blob;
        mime: string;
        fileName: string;
        durationSec?: number;
      }> = [];

      if (pdfFile) {
        queue.push({ kind: 'PDF', blob: pdfFile, mime: pdfFile.type, fileName: pdfFile.name });
      }
      for (const img of imageFiles) {
        queue.push({ kind: 'IMAGE', blob: img, mime: img.type, fileName: img.name });
      }
      if (voiceBlob) {
        const ext = voiceBlob.mime.includes('mp4') ? 'm4a' : 'webm';
        queue.push({
          kind: 'AUDIO',
          blob: voiceBlob.blob,
          mime: voiceBlob.mime,
          fileName: `voice_${Date.now()}.${ext}`,
          durationSec: voiceBlob.durationSec,
        });
      }

      for (let i = 0; i < queue.length; i++) {
        const item = queue[i]!;
        const presign = await presignTeacherUpload({
          kind: item.kind,
          mime: item.mime,
          sizeBytes: item.blob.size,
          fileName: item.fileName,
        });

        await uploadFileDirectToR2(presign.uploadUrl, item.blob, presign.mime, (pct) => {
          const overall = Math.round(((i + pct / 100) / queue.length) * 100);
          setUploadProgress(overall);
        });

        uploadedAttachments.push({
          kind: item.kind,
          key: presign.key,
          mime: presign.mime,
          sizeBytes: item.blob.size,
          fileName: item.fileName,
          ...(item.durationSec ? { durationSec: item.durationSec } : {}),
        });
      }

      await createTeacherMessage({
        audience: 'STUDENTS',
        targetType,
        ...(targetType === 'GROUP' ? { groupId: selectedGroupId } : {}),
        ...(targetType === 'GRADE' ? { gradeLevel: selectedGrade } : {}),
        ...(title.trim() ? { title: title.trim() } : {}),
        body: body.trim(),
        attachments: uploadedAttachments,
        clientRequestId: generateRequestId(),
      });

      toast.success('تم إرسال الرسالة والملفات للطلاب بنجاح!');
      setTitle('');
      setBody('');
      setPdfFile(null);
      setImageFiles([]);
      if (voiceBlob?.url) URL.revokeObjectURL(voiceBlob.url);
      setVoiceBlob(null);
      queryClient.invalidateQueries({ queryKey: QK.teacherMessages.all });
    } catch (err: any) {
      toast.error(err?.response?.data?.message || err?.message || 'حدث خطأ أثناء الإرسال');
    } finally {
      setIsUploading(false);
      setUploadProgress(null);
    }
  };

  const messages: TeacherMessage[] = historyData?.messages || [];

  return (
    <div className="space-y-6" dir="rtl">
      {/* Composer Card */}
      <div className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5 space-y-5">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div>
            <h2 className="text-lg font-bold text-gray-900">إرسال رسالة أو ملفات للطلاب</h2>
            <p className="text-xs text-gray-500 mt-0.5">
              تصل للطلاب فقط (منفصلة تماماً عن رسائل أولياء الأمور) — PDF، صور، أو تسجيل صوتي
            </p>
          </div>
          {audiencePreview && (
            <Badge variant="secondary" className="gap-1.5 py-1.5 px-3 text-xs">
              <Users className="h-3.5 w-3.5 text-primary" />
              <span>{audiencePreview.targetStudentCount} طالب مستهدف</span>
            </Badge>
          )}
        </div>

        {/* Target Selector */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label className="text-sm font-semibold text-gray-700">توجيه إلى</label>
            <Select
              value={targetType}
              onValueChange={(val) => setTargetType(val as TeacherMessageTargetType)}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ALL">كل طلابي</SelectItem>
                <SelectItem value="GRADE">مرحلة دراسية محددة</SelectItem>
                <SelectItem value="GROUP">مجموعة محددة</SelectItem>
              </SelectContent>
            </Select>
          </div>

          {targetType === 'GROUP' && (
            <div className="space-y-1.5">
              <label className="text-sm font-semibold text-gray-700">اختر المجموعة</label>
              <Select value={selectedGroupId} onValueChange={setSelectedGroupId}>
                <SelectTrigger>
                  <SelectValue placeholder="اختر المجموعة..." />
                </SelectTrigger>
                <SelectContent>
                  {groups.map((g) => (
                    <SelectItem key={g._id} value={g._id}>
                      {g.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          {targetType === 'GRADE' && (
            <div className="space-y-1.5">
              <label className="text-sm font-semibold text-gray-700">اختر المرحلة</label>
              <Select value={selectedGrade} onValueChange={setSelectedGrade}>
                <SelectTrigger>
                  <SelectValue placeholder="اختر المرحلة..." />
                </SelectTrigger>
                <SelectContent>
                  {allowedGrades.map((gr) => (
                    <SelectItem key={gr} value={gr}>
                      {gr}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
        </div>

        {/* Title & Body */}
        <div className="space-y-3">
          <Input
            placeholder="عنوان الرسالة أو الملزمة (اختياري)..."
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={80}
          />
          <Textarea
            rows={3}
            placeholder="اكتب رسالتك للطلاب هنا (اختياري في حالة إرفاق ملف أو صوت)..."
            value={body}
            onChange={(e) => setBody(e.target.value)}
            maxLength={1000}
          />
        </div>

        {/* Attachment Buttons */}
        <div className="flex flex-wrap items-center gap-2.5">
          <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-gray-200 bg-gray-50 hover:bg-gray-100 text-xs font-semibold text-gray-700 cursor-pointer">
            <FileText className="h-4 w-4 text-red-500" />
            <span>إرفاق PDF (حتى 20MB)</span>
            <input type="file" accept="application/pdf" className="hidden" onChange={handlePdfSelect} />
          </label>

          <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-gray-200 bg-gray-50 hover:bg-gray-100 text-xs font-semibold text-gray-700 cursor-pointer">
            <ImageIcon className="h-4 w-4 text-blue-500" />
            <span>إرفاق صور (حتى 10)</span>
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              multiple
              className="hidden"
              onChange={handleImagesSelect}
            />
          </label>

          {!isRecording ? (
            <Button type="button" variant="outline" size="sm" onClick={startRecording} className="rounded-xl gap-1.5">
              <Mic className="h-4 w-4 text-emerald-600" />
              <span>تسجيل فويس (حتى 5 دقايق)</span>
            </Button>
          ) : (
            <Button
              type="button"
              variant="destructive"
              size="sm"
              onClick={stopRecording}
              className="rounded-xl gap-1.5 animate-pulse"
            >
              <Square className="h-3.5 w-3.5" />
              <span>إيقاف التسجيل ({Math.floor(recordingSec / 60)}:{String(recordingSec % 60).padStart(2, '0')})</span>
            </Button>
          )}
        </div>

        {/* Pending Attachments Preview */}
        {(pdfFile || imageFiles.length > 0 || voiceBlob) && (
          <div className="space-y-2 p-3 rounded-xl bg-slate-50 border border-slate-200">
            {pdfFile && (
              <div className="flex items-center justify-between text-xs bg-white p-2 rounded-lg border">
                <span className="flex items-center gap-2 font-medium text-gray-800">
                  <FileText className="h-4 w-4 text-red-500" />
                  {pdfFile.name} ({formatSize(pdfFile.size)})
                </span>
                <button onClick={() => setPdfFile(null)} className="text-gray-400 hover:text-red-500">
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}

            {imageFiles.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {imageFiles.map((img, idx) => (
                  <div
                    key={`${img.name}-${idx}`}
                    className="flex items-center gap-1.5 text-xs bg-white px-2.5 py-1.5 rounded-lg border"
                  >
                    <ImageIcon className="h-3.5 w-3.5 text-blue-500" />
                    <span className="max-w-[130px] truncate">{img.name}</span>
                    <button
                      onClick={() => setImageFiles((prev) => prev.filter((_, i) => i !== idx))}
                      className="text-gray-400 hover:text-red-500"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {voiceBlob && (
              <div className="flex items-center justify-between gap-3 bg-white p-2 rounded-lg border">
                <audio controls src={voiceBlob.url} className="h-9 flex-1" />
                <button
                  onClick={() => {
                    URL.revokeObjectURL(voiceBlob.url);
                    setVoiceBlob(null);
                  }}
                  className="text-gray-400 hover:text-red-500 p-1"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            )}
          </div>
        )}

        {/* Upload Progress Bar */}
        {uploadProgress !== null && (
          <div className="space-y-1">
            <div className="flex justify-between text-xs text-gray-600">
              <span>جاري رفع الملفات...</span>
              <span>{uploadProgress}%</span>
            </div>
            <div className="h-2 w-full bg-gray-100 rounded-full overflow-hidden">
              <div
                className="h-full bg-primary transition-all duration-200"
                style={{ width: `${uploadProgress}%` }}
              />
            </div>
          </div>
        )}

        <div className="flex justify-end">
          <Button onClick={handleSend} disabled={isUploading || isRecording} className="min-w-[150px] gap-2">
            {isUploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            <span>إرسال للطلاب</span>
          </Button>
        </div>
      </div>

      {/* History Card */}
      <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-gray-100 bg-gray-50/50">
          <h3 className="font-bold text-gray-800">سجل رسائل وملفات الطلاب</h3>
        </div>

        {isLoadingHistory ? (
          <div className="flex justify-center py-10">
            <Loader2 className="h-7 w-7 animate-spin text-primary/50" />
          </div>
        ) : messages.length === 0 ? (
          <div className="p-10 text-center text-sm text-gray-400">
            لم يتم إرسال أي رسائل أو ملفات للطلاب بعد
          </div>
        ) : (
          <div className="divide-y divide-gray-100">
            {messages.map((m) => (
              <div key={m._id} className="p-4 flex items-start justify-between gap-4 hover:bg-gray-50/50">
                <div className="space-y-1.5 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="outline" className="text-[11px]">
                      {m.targetType === 'ALL'
                        ? 'كل الطلاب'
                        : m.targetType === 'GROUP'
                          ? m.groupName || 'مجموعة'
                          : m.gradeLevel || 'مرحلة'}
                    </Badge>
                    {m.hasAttachments && (
                      <Badge className="text-[11px] bg-blue-50 text-blue-700 hover:bg-blue-50 gap-1">
                        <Paperclip className="h-3 w-3" />
                        {m.attachments?.length || 0} مرفق
                      </Badge>
                    )}
                    <span className="text-xs text-gray-400">
                      {new Date(m.createdAt).toLocaleString('ar-EG')}
                    </span>
                  </div>
                  {m.title && <p className="font-bold text-gray-900 text-sm">{m.title}</p>}
                  {m.body && <p className="text-sm text-gray-700 whitespace-pre-line">{m.body}</p>}
                  <div className="flex items-center gap-4 text-xs text-gray-500 pt-1">
                    <span className="flex items-center gap-1">
                      <Users className="h-3.5 w-3.5" />
                      المستهدفون: {m.targetStudentCount}
                    </span>
                    <span className="flex items-center gap-1 text-emerald-600 font-medium">
                      <Eye className="h-3.5 w-3.5" />
                      فتحها: {m.readCount ?? 0}
                    </span>
                  </div>
                </div>

                <Button
                  variant="ghost"
                  size="icon"
                  className="text-gray-400 hover:text-red-600"
                  disabled={deleteMutation.isPending}
                  onClick={() => {
                    if (window.confirm('هل أنت متأكد من حذف هذه الرسالة وملفاتها نهائياً؟')) {
                      deleteMutation.mutate(m._id);
                    }
                  }}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
