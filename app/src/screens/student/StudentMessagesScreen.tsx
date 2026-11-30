import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  RefreshControl,
  ActivityIndicator,
  Modal,
  TextInput,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  StudentMessagesApi,
  StudentMessageItem,
  StudentInquiryItem,
} from '../../api/student-messages.api';
import { useActiveChild } from '../../hooks/useActiveChild';
import { showAlert } from '../../utils/alert.util';
import { colors } from '../../theme/colors';
import { typography } from '../../theme/typography';
import { spacing } from '../../theme/spacing';
import { MessageSquare, CheckCheck, HelpCircle, Plus, Send, X } from 'lucide-react-native';

type SectionTab = 'MESSAGES' | 'INQUIRIES';
type StudentInquiryCategory = 'GENERAL' | 'ACADEMIC_LEVEL' | 'ABSENCE_EXCUSE' | 'GROUP_CHANGE';

const CATEGORY_OPTIONS: Array<{ key: StudentInquiryCategory; label: string }> = [
  { key: 'GENERAL', label: 'استفسار عام' },
  { key: 'ACADEMIC_LEVEL', label: 'سؤال في المادة / الدرجات' },
  { key: 'ABSENCE_EXCUSE', label: 'اعتذار عن غياب' },
  { key: 'GROUP_CHANGE', label: 'طلب تغيير مجموعة' },
];

const STATUS_LABELS: Record<string, string> = {
  PENDING: 'في انتظار الرد',
  ESCALATED: 'محوّل للمعلم',
  REPLIED: 'تم الرد',
  CANCELLED: 'ملغى',
};

export const StudentMessagesScreen: React.FC = () => {
  const { activeStudentId, activeSubject } = useActiveChild();
  const queryClient = useQueryClient();

  const [activeTab, setActiveTab] = useState<SectionTab>('MESSAGES');
  const [composeOpen, setComposeOpen] = useState(false);
  const [category, setCategory] = useState<StudentInquiryCategory>('GENERAL');
  const [body, setBody] = useState('');

  const {
    data: msgData,
    isLoading: isLoadingMsgs,
    refetch: refetchMsgs,
    isRefetching: isRefetchingMsgs,
  } = useQuery({
    queryKey: ['student-text-messages', activeStudentId],
    queryFn: () =>
      StudentMessagesApi.getFeed({
        studentId: activeStudentId || undefined,
        type: 'TEXT',
        limit: 30,
      }),
    enabled: !!activeStudentId,
  });

  const {
    data: inqData,
    isLoading: isLoadingInq,
    refetch: refetchInq,
    isRefetching: isRefetchingInq,
  } = useQuery({
    queryKey: ['student-inquiries', activeStudentId],
    queryFn: () =>
      StudentMessagesApi.getInquiries({
        studentId: activeStudentId || undefined,
        limit: 30,
      }),
    enabled: !!activeStudentId && activeTab === 'INQUIRIES',
  });

  const createInqMutation = useMutation({
    mutationFn: () =>
      StudentMessagesApi.createInquiry({
        studentId: activeStudentId,
        category,
        body: body.trim(),
        clientRequestId: `stu_inq_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      }),
    onSuccess: () => {
      setBody('');
      setComposeOpen(false);
      queryClient.invalidateQueries({ queryKey: ['student-inquiries', activeStudentId] });
      showAlert('تم الإرسال', 'تم إرسال استفسارك للمعلم بنجاح');
    },
    onError: (err: any) => {
      showAlert('تعذر الإرسال', err?.response?.data?.message || 'حدث خطأ أثناء إرسال الاستفسار');
    },
  });

  const handleOpenMessage = async (msg: StudentMessageItem) => {
    if (!msg.isRead) {
      await StudentMessagesApi.markRead(msg.id).catch(() => {});
      queryClient.invalidateQueries({ queryKey: ['student-text-messages', activeStudentId] });
    }
  };

  const messages = msgData?.messages ?? [];
  const inquiries: StudentInquiryItem[] = inqData?.inquiries ?? [];

  return (
    <View style={styles.root}>
      <SafeAreaView style={styles.safe} edges={['top']}>
        <View style={styles.header}>
          <Text style={styles.headerTitle}>الرسايل والاستفسارات</Text>
          {activeSubject ? (
            <Text style={styles.headerSub}>
              {activeSubject.teacherName} • {activeSubject.subject}
            </Text>
          ) : null}
        </View>

        {/* Segmented Switch: Teacher Messages vs Student Inquiries */}
        <View style={styles.segmentWrap}>
          <TouchableOpacity
            style={[styles.segmentBtn, activeTab === 'MESSAGES' && styles.segmentBtnActive]}
            onPress={() => setActiveTab('MESSAGES')}
          >
            <MessageSquare
              size={15}
              color={activeTab === 'MESSAGES' ? '#ffffff' : '#475569'}
            />
            <Text style={[styles.segmentText, activeTab === 'MESSAGES' && styles.segmentTextActive]}>
              رسايل المدرس
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.segmentBtn, activeTab === 'INQUIRIES' && styles.segmentBtnActive]}
            onPress={() => setActiveTab('INQUIRIES')}
          >
            <HelpCircle
              size={15}
              color={activeTab === 'INQUIRIES' ? '#ffffff' : '#475569'}
            />
            <Text style={[styles.segmentText, activeTab === 'INQUIRIES' && styles.segmentTextActive]}>
              استفساراتي
            </Text>
          </TouchableOpacity>
        </View>

        {activeTab === 'MESSAGES' ? (
          isLoadingMsgs ? (
            <View style={styles.center}>
              <ActivityIndicator size="large" color={colors.primary} />
            </View>
          ) : (
            <FlatList
              data={messages}
              keyExtractor={(item) => item.id}
              contentContainerStyle={styles.listContent}
              refreshControl={<RefreshControl refreshing={isRefetchingMsgs} onRefresh={refetchMsgs} />}
              ListEmptyComponent={
                <View style={styles.emptyBox}>
                  <MessageSquare size={44} color="#94a3b8" />
                  <Text style={styles.emptyTitle}>لا توجد رسايل حالياً</Text>
                  <Text style={styles.emptyDesc}>
                    رسايل وتنبيهات المدرس لمجموعتك ستظهر هنا أولاً بأول
                  </Text>
                </View>
              }
              renderItem={({ item }) => (
                <TouchableOpacity
                  style={[styles.card, !item.isRead && styles.cardUnread]}
                  activeOpacity={0.85}
                  onPress={() => handleOpenMessage(item)}
                >
                  <View style={styles.cardHeader}>
                    <View style={styles.statusRow}>
                      <Text style={styles.dateText}>
                        {new Date(item.createdAt).toLocaleDateString('ar-EG', {
                          day: 'numeric',
                          month: 'short',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </Text>
                      {item.isRead ? <CheckCheck size={14} color="#10b981" /> : null}
                    </View>
                    <Text style={styles.teacherBadge}>{item.teacherName}</Text>
                  </View>

                  {item.title ? <Text style={styles.cardTitle}>{item.title}</Text> : null}
                  <Text style={styles.cardBody}>{item.body}</Text>
                </TouchableOpacity>
              )}
            />
          )
        ) : (
          <View style={{ flex: 1 }}>
            <View style={styles.inquiryActionRow}>
              <TouchableOpacity
                style={styles.newInquiryBtn}
                activeOpacity={0.85}
                onPress={() => setComposeOpen(true)}
                disabled={!activeStudentId}
              >
                <Plus size={18} color="#ffffff" />
                <Text style={styles.newInquiryBtnText}>إرسال استفسار جديد للمعلم</Text>
              </TouchableOpacity>
            </View>

            {isLoadingInq ? (
              <View style={styles.center}>
                <ActivityIndicator size="large" color={colors.primary} />
              </View>
            ) : (
              <FlatList
                data={inquiries}
                keyExtractor={(item) => item._id}
                contentContainerStyle={styles.listContent}
                refreshControl={<RefreshControl refreshing={isRefetchingInq} onRefresh={refetchInq} />}
                ListEmptyComponent={
                  <View style={styles.emptyBox}>
                    <HelpCircle size={44} color="#94a3b8" />
                    <Text style={styles.emptyTitle}>لم ترسل أي استفسار بعد</Text>
                    <Text style={styles.emptyDesc}>
                      اضغط على «إرسال استفسار جديد» للتواصل مباشرة مع معلمك
                    </Text>
                  </View>
                }
                renderItem={({ item }) => (
                  <View style={styles.card}>
                    <View style={styles.cardHeader}>
                      <Text style={styles.dateText}>
                        {new Date(item.createdAt).toLocaleDateString('ar-EG', {
                          day: 'numeric',
                          month: 'short',
                        })}
                      </Text>
                      <View
                        style={[
                          styles.statusPill,
                          item.status === 'REPLIED'
                            ? styles.statusReplied
                            : styles.statusPending,
                        ]}
                      >
                        <Text
                          style={[
                            styles.statusPillText,
                            item.status === 'REPLIED'
                              ? { color: '#047857' }
                              : { color: '#b45309' },
                          ]}
                        >
                          {STATUS_LABELS[item.status] || item.status}
                        </Text>
                      </View>
                    </View>

                    <Text style={styles.cardBody}>{item.body}</Text>

                    {item.reply ? (
                      <View style={styles.replyBox}>
                        <Text style={styles.replyAuthor}>رد {item.reply.repliedByName}:</Text>
                        <Text style={styles.replyBody}>{item.reply.body}</Text>
                      </View>
                    ) : null}
                  </View>
                )}
              />
            )}
          </View>
        )}
      </SafeAreaView>

      {/* Compose Student Inquiry Modal */}
      <Modal
        visible={composeOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setComposeOpen(false)}
      >
        <KeyboardAvoidingView
          style={styles.modalBackdrop}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <TouchableOpacity onPress={() => setComposeOpen(false)}>
                <X size={22} color="#64748b" />
              </TouchableOpacity>
              <Text style={styles.modalTitle}>استفسار جديد للمعلم</Text>
            </View>

            <View style={styles.catGrid}>
              {CATEGORY_OPTIONS.map((c) => {
                const active = category === c.key;
                return (
                  <TouchableOpacity
                    key={c.key}
                    style={[styles.catChip, active && styles.catChipActive]}
                    onPress={() => setCategory(c.key)}
                  >
                    <Text style={[styles.catChipText, active && styles.catChipTextActive]}>
                      {c.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <TextInput
              style={styles.textArea}
              multiline
              numberOfLines={4}
              placeholder="اكتب استفسارك هنا بوضوح..."
              placeholderTextColor="#94a3b8"
              value={body}
              onChangeText={setBody}
              textAlign="right"
              textAlignVertical="top"
              maxLength={1000}
            />

            <TouchableOpacity
              style={[
                styles.sendBtn,
                (!body.trim() || createInqMutation.isPending) && { opacity: 0.6 },
              ]}
              disabled={!body.trim() || createInqMutation.isPending}
              onPress={() => createInqMutation.mutate()}
            >
              {createInqMutation.isPending ? (
                <ActivityIndicator size="small" color="#ffffff" />
              ) : (
                <>
                  <Send size={16} color="#ffffff" />
                  <Text style={styles.sendBtnText}>إرسال الاستفسار</Text>
                </>
              )}
            </TouchableOpacity>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.background },
  safe: { flex: 1 },
  header: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.sm,
    alignItems: 'flex-end',
  },
  headerTitle: {
    fontFamily: typography.extraBold,
    fontSize: 22,
    color: colors.text,
  },
  headerSub: {
    fontFamily: typography.medium,
    fontSize: 13,
    color: colors.textSecondary,
    marginTop: 2,
  },
  segmentWrap: {
    flexDirection: 'row-reverse',
    gap: 8,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.sm,
  },
  segmentBtn: {
    flex: 1,
    flexDirection: 'row-reverse',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: '#e2e8f0',
  },
  segmentBtnActive: {
    backgroundColor: colors.primary,
  },
  segmentText: {
    fontFamily: typography.bold,
    fontSize: 13,
    color: '#475569',
  },
  segmentTextActive: {
    color: '#ffffff',
  },
  inquiryActionRow: {
    paddingHorizontal: spacing.lg,
    paddingTop: 4,
    paddingBottom: 8,
  },
  newInquiryBtn: {
    flexDirection: 'row-reverse',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#0284c7',
    paddingVertical: 12,
    borderRadius: 14,
  },
  newInquiryBtnText: {
    fontFamily: typography.bold,
    fontSize: 14,
    color: '#ffffff',
  },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  listContent: { padding: spacing.lg, gap: spacing.md, paddingBottom: 40 },
  card: {
    backgroundColor: '#ffffff',
    borderRadius: 18,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    gap: 6,
  },
  cardUnread: {
    borderColor: colors.primary,
    backgroundColor: '#f0f9ff',
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  teacherBadge: {
    fontFamily: typography.bold,
    fontSize: 12,
    color: colors.primary,
  },
  dateText: {
    fontFamily: typography.regular,
    fontSize: 11,
    color: '#64748b',
  },
  cardTitle: {
    fontFamily: typography.bold,
    fontSize: 16,
    color: colors.text,
    textAlign: 'right',
  },
  cardBody: {
    fontFamily: typography.regular,
    fontSize: 14,
    color: '#1e293b',
    textAlign: 'right',
    lineHeight: 22,
  },
  statusPill: {
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 999,
  },
  statusPending: { backgroundColor: '#fef3c7' },
  statusReplied: { backgroundColor: '#d1fae5' },
  statusPillText: { fontFamily: typography.bold, fontSize: 11 },
  replyBox: {
    marginTop: 6,
    padding: 10,
    borderRadius: 12,
    backgroundColor: '#f0fdf4',
    borderWidth: 1,
    borderColor: '#bbf7d0',
    gap: 4,
  },
  replyAuthor: {
    fontFamily: typography.bold,
    fontSize: 12,
    color: '#047857',
    textAlign: 'right',
  },
  replyBody: {
    fontFamily: typography.regular,
    fontSize: 13,
    color: '#14532d',
    textAlign: 'right',
    lineHeight: 20,
  },
  emptyBox: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 64,
    gap: 8,
  },
  emptyTitle: {
    fontFamily: typography.bold,
    fontSize: 16,
    color: colors.text,
  },
  emptyDesc: {
    fontFamily: typography.regular,
    fontSize: 13,
    color: colors.textSecondary,
    textAlign: 'center',
    paddingHorizontal: 24,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.6)',
    justifyContent: 'flex-end',
  },
  modalCard: {
    backgroundColor: '#ffffff',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: spacing.lg,
    gap: 14,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  modalTitle: {
    fontFamily: typography.extraBold,
    fontSize: 17,
    color: colors.text,
  },
  catGrid: {
    flexDirection: 'row-reverse',
    flexWrap: 'wrap',
    gap: 8,
  },
  catChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: '#f1f5f9',
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  catChipActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  catChipText: { fontFamily: typography.bold, fontSize: 12, color: '#475569' },
  catChipTextActive: { color: '#ffffff' },
  textArea: {
    borderWidth: 1,
    borderColor: '#cbd5e1',
    borderRadius: 14,
    padding: 12,
    minHeight: 110,
    fontFamily: typography.regular,
    fontSize: 14,
    color: colors.text,
  },
  sendBtn: {
    flexDirection: 'row-reverse',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: colors.primary,
    paddingVertical: 14,
    borderRadius: 14,
  },
  sendBtnText: { fontFamily: typography.bold, fontSize: 15, color: '#ffffff' },
});
