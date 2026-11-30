import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  RefreshControl,
  Linking,
  Modal,
  Image,
  ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useQuery } from '@tanstack/react-query';
import { StudentMessagesApi, StudentMessageItem, StudentMessageAttachment } from '../../api/student-messages.api';
import { useActiveChild } from '../../hooks/useActiveChild';
import { colors } from '../../theme/colors';
import { typography } from '../../theme/typography';
import { spacing } from '../../theme/spacing';
import { FileText, Image as ImageIcon, Mic, FolderOpen, X, ExternalLink } from 'lucide-react-native';

type KindFilter = 'ALL' | 'PDF' | 'IMAGE' | 'AUDIO';

function formatBytes(bytes: number): string {
  if (!bytes) return '';
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const StudentFilesScreen: React.FC = () => {
  const { activeStudentId, activeSubject } = useActiveChild();
  const [kindFilter, setKindFilter] = useState<KindFilter>('ALL');
  const [previewImageUrl, setPreviewImageUrl] = useState<string | null>(null);

  const { data, isLoading, refetch, isRefetching } = useQuery({
    queryKey: ['student-files', activeStudentId, kindFilter],
    queryFn: () =>
      StudentMessagesApi.getFeed({
        studentId: activeStudentId || undefined,
        type: 'FILES',
        ...(kindFilter !== 'ALL' ? { kind: kindFilter } : {}),
        limit: 30,
      }),
    enabled: !!activeStudentId,
  });

  const handleOpenAttachment = (msg: StudentMessageItem, att: StudentMessageAttachment) => {
    StudentMessagesApi.markRead(msg.id).catch(() => {});
    if (!att.url) return;

    if (att.kind === 'IMAGE') {
      setPreviewImageUrl(att.url);
    } else {
      // Opens PDF or Voice note cleanly via system viewer / browser (works in OTA 1.0.0 & 1.1.0)
      Linking.openURL(att.url).catch(() => {});
    }
  };

  const messages = data?.messages ?? [];

  return (
    <View style={styles.root}>
      <SafeAreaView style={styles.safe} edges={['top']}>
        <View style={styles.header}>
          <Text style={styles.headerTitle}>الملفات والصور</Text>
          {activeSubject ? (
            <Text style={styles.headerSub}>
              {activeSubject.teacherName} • {activeSubject.subject}
            </Text>
          ) : null}
        </View>

        {/* Filter Chips */}
        <View style={styles.filtersRow}>
          {(
            [
              { key: 'ALL', label: 'الكل' },
              { key: 'PDF', label: 'PDF' },
              { key: 'IMAGE', label: 'صور' },
              { key: 'AUDIO', label: 'فويس' },
            ] as const
          ).map((f) => {
            const active = kindFilter === f.key;
            return (
              <TouchableOpacity
                key={f.key}
                style={[styles.chip, active && styles.chipActive]}
                onPress={() => setKindFilter(f.key)}
              >
                <Text style={[styles.chipText, active && styles.chipTextActive]}>{f.label}</Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {isLoading ? (
          <View style={styles.center}>
            <ActivityIndicator size="large" color={colors.primary} />
          </View>
        ) : (
          <FlatList
            data={messages}
            keyExtractor={(item) => item.id}
            contentContainerStyle={styles.listContent}
            refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={refetch} />}
            ListEmptyComponent={
              <View style={styles.emptyBox}>
                <FolderOpen size={44} color="#94a3b8" />
                <Text style={styles.emptyTitle}>لا توجد ملفات حالياً</Text>
                <Text style={styles.emptyDesc}>
                  عندما يرفع المدرس ملفات PDF أو صور أو رسائل صوتية ستظهر هنا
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
                  <Text style={styles.teacherBadge}>{item.teacherName}</Text>
                </View>

                {item.title ? <Text style={styles.cardTitle}>{item.title}</Text> : null}
                {item.body ? <Text style={styles.cardBody}>{item.body}</Text> : null}

                <View style={styles.attachmentsWrap}>
                  {item.attachments.map((att, idx) => {
                    const Icon =
                      att.kind === 'PDF' ? FileText : att.kind === 'IMAGE' ? ImageIcon : Mic;
                    const accent =
                      att.kind === 'PDF' ? '#ef4444' : att.kind === 'IMAGE' ? '#2563eb' : '#059669';
                    const label =
                      att.kind === 'PDF'
                        ? att.fileName || 'ملف PDF'
                        : att.kind === 'AUDIO'
                          ? `رسالة صوتية${att.durationSec ? ` (${att.durationSec} ث)` : ''}`
                          : att.fileName || `صورة ${idx + 1}`;

                    return (
                      <TouchableOpacity
                        key={`${item.id}-${idx}`}
                        style={styles.attachmentRow}
                        activeOpacity={0.8}
                        onPress={() => handleOpenAttachment(item, att)}
                      >
                        <ExternalLink size={16} color="#64748b" />
                        <View style={styles.attachmentInfo}>
                          <Text style={styles.attachmentName} numberOfLines={1}>
                            {label}
                          </Text>
                          <Text style={styles.attachmentMeta}>{formatBytes(att.sizeBytes)}</Text>
                        </View>
                        <View style={[styles.attIconBox, { backgroundColor: `${accent}18` }]}>
                          <Icon size={18} color={accent} />
                        </View>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>
            )}
          />
        )}
      </SafeAreaView>

      {/* Fullscreen Image Preview Modal */}
      <Modal
        visible={!!previewImageUrl}
        transparent
        animationType="fade"
        onRequestClose={() => setPreviewImageUrl(null)}
      >
        <View style={styles.imageModalBg}>
          <TouchableOpacity
            style={styles.closeModalBtn}
            onPress={() => setPreviewImageUrl(null)}
          >
            <X size={26} color="#ffffff" />
          </TouchableOpacity>
          {previewImageUrl ? (
            <Image
              source={{ uri: previewImageUrl }}
              style={styles.fullImage}
              resizeMode="contain"
            />
          ) : null}
        </View>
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
  filtersRow: {
    flexDirection: 'row-reverse',
    gap: 8,
    paddingHorizontal: spacing.lg,
    paddingBottom: spacing.sm,
  },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: '#e2e8f0',
  },
  chipActive: {
    backgroundColor: colors.primary,
  },
  chipText: {
    fontFamily: typography.bold,
    fontSize: 12,
    color: '#334155',
  },
  chipTextActive: {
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
    gap: 8,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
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
    fontSize: 13,
    color: colors.textSecondary,
    textAlign: 'right',
    lineHeight: 20,
  },
  attachmentsWrap: { gap: 8, marginTop: 4 },
  attachmentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#f8fafc',
    borderRadius: 12,
    padding: 10,
    borderWidth: 1,
    borderColor: '#e2e8f0',
  },
  attIconBox: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  attachmentInfo: { flex: 1, alignItems: 'flex-end' },
  attachmentName: {
    fontFamily: typography.bold,
    fontSize: 13,
    color: '#0f172a',
  },
  attachmentMeta: {
    fontFamily: typography.regular,
    fontSize: 11,
    color: '#64748b',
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
  imageModalBg: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.94)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  closeModalBtn: {
    position: 'absolute',
    top: 48,
    right: 20,
    zIndex: 10,
    padding: 8,
  },
  fullImage: {
    width: '94%',
    height: '80%',
  },
});
