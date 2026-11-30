import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  RefreshControl,
  ActivityIndicator,
  StatusBar,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import { useActiveChild } from '../../hooks/useActiveChild';
import { TeacherTabs } from '../../components/common/TeacherTabs';
import { StudentQrCardModal } from '../../components/common/StudentQrCardModal';
import { typography } from '../../theme/typography';
import { spacing } from '../../theme/spacing';
import {
  QrCode,
  CalendarCheck,
  Award,
  FolderOpen,
  MessageSquare,
  ChevronLeft,
} from 'lucide-react-native';

export const StudentHomeScreen: React.FC = () => {
  const navigation = useNavigation<any>();
  const {
    child,
    subjects,
    activeSubject,
    activeStudentId,
    selectedSubjectId,
    setSelectedSubjectId,
    isLoading,
    refetch,
    isRefetching,
  } = useActiveChild();

  const [qrVisible, setQrVisible] = useState(false);

  // Strictly isolated per active teacher/center — NEVER fall back to another teacher's stats!
  const isCenter = Boolean(activeSubject?.isCenter);
  const attendanceRate = activeSubject ? (activeSubject.attendanceRate ?? 0) : 0;
  const latestExam = !isCenter ? (activeSubject?.latestExam ?? null) : null;
  const centerCheckInsCount = isCenter ? ((activeSubject as any)?.checkInsCount ?? 0) : 0;
  const studentName = child?.studentName || 'الطالب';
  const firstName = studentName.split(' ')[0] || studentName;

  if (isLoading && !child) {
    return (
      <View style={styles.loadingRoot}>
        <ActivityIndicator size="large" color="#38bdf8" />
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <StatusBar barStyle="light-content" backgroundColor="#07152b" />
      <SafeAreaView style={styles.safe} edges={['top']}>
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          refreshControl={
            <RefreshControl
              refreshing={isRefetching}
              onRefresh={refetch}
              tintColor="#38bdf8"
            />
          }
        >
          {/* Top Greeting + QR Button */}
          <View style={styles.headerRow}>
            <TouchableOpacity
              style={styles.qrChip}
              activeOpacity={0.85}
              onPress={() => setQrVisible(true)}
            >
              <QrCode size={18} color="#07152b" />
              <Text style={styles.qrChipText}>كارتي</Text>
            </TouchableOpacity>

            <View style={styles.greetingCol}>
              <Text style={styles.greetingLabel}>أهلاً بك يا {firstName}</Text>
              <Text style={styles.greetingSub}>
                {activeSubject
                  ? `${activeSubject.teacherName} • ${activeSubject.subject}`
                  : child?.gradeLevel || 'حساب الطالب'}
              </Text>
            </View>
          </View>

          {/* Teacher/Subject Selector (when enrolled with 1+ teachers) */}
          {subjects.length > 1 ? (
            <View style={styles.teachersWrap}>
              <TeacherTabs
                subjects={subjects}
                selectedSubjectId={selectedSubjectId}
                onSelect={setSelectedSubjectId}
                variant="navy"
              />
            </View>
          ) : null}

          {/* Hero Student Card (QR Quick Banner) */}
          <TouchableOpacity
            style={styles.heroCard}
            activeOpacity={0.9}
            onPress={() => setQrVisible(true)}
          >
            <View style={styles.heroIconWrap}>
              <QrCode size={32} color="#38bdf8" />
            </View>
            <View style={styles.heroTextCol}>
              <Text style={styles.heroTitle}>{studentName}</Text>
              <Text style={styles.heroMeta}>
                {activeSubject?.groupName || child?.gradeLevel || 'اضغط لعرض كارت الحضور الذكي'}
              </Text>
              <Text style={styles.heroHint}>اضغط لفتح كارت الـ QR لتسجيل الحضور</Text>
            </View>
          </TouchableOpacity>

          {/* Quick Stats Row — Strictly isolated per Teacher vs Center (ZERO Financials) */}
          {isCenter ? (
            <View style={styles.statsRow}>
              <TouchableOpacity
                style={styles.statCard}
                activeOpacity={0.85}
                onPress={() => navigation.navigate('StudentAttendanceTab')}
              >
                <View style={[styles.statIconBox, { backgroundColor: 'rgba(56,189,248,0.16)' }]}>
                  <CalendarCheck size={20} color="#38bdf8" />
                </View>
                <Text style={styles.statValue}>{centerCheckInsCount}</Text>
                <Text style={styles.statLabel}>مرات دخول السنتر</Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.statCard}
                activeOpacity={0.85}
                onPress={() => navigation.navigate('StudentAttendanceTab')}
              >
                <View style={[styles.statIconBox, { backgroundColor: 'rgba(16,185,129,0.16)' }]}>
                  <CalendarCheck size={20} color="#34d399" />
                </View>
                <Text style={styles.statValue}>{attendanceRate}%</Text>
                <Text style={styles.statLabel}>نسبة حضور السنتر</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <View style={styles.statsRow}>
              <TouchableOpacity
                style={styles.statCard}
                activeOpacity={0.85}
                onPress={() => navigation.navigate('StudentGradesTab')}
              >
                <View style={[styles.statIconBox, { backgroundColor: 'rgba(16,185,129,0.16)' }]}>
                  <Award size={20} color="#34d399" />
                </View>
                <Text style={styles.statValue}>
                  {latestExam ? `${latestExam.score}/${latestExam.totalMarks}` : '—'}
                </Text>
                <Text style={styles.statLabel} numberOfLines={1}>
                  {latestExam ? latestExam.title : 'لا توجد امتحانات بعد'}
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.statCard}
                activeOpacity={0.85}
                onPress={() => navigation.navigate('StudentAttendanceTab')}
              >
                <View style={[styles.statIconBox, { backgroundColor: 'rgba(56,189,248,0.16)' }]}>
                  <CalendarCheck size={20} color="#38bdf8" />
                </View>
                <Text style={styles.statValue}>{attendanceRate}%</Text>
                <Text style={styles.statLabel}>نسبة الحضور</Text>
              </TouchableOpacity>
            </View>
          )}

          {/* Main Sections Quick Access — Isolated for Teacher vs Center */}
          <Text style={styles.sectionTitle}>
            {isCenter ? 'خدمات السنتر' : 'أقسامك الدراسية'}
          </Text>
          <View style={styles.actionsList}>
            {!isCenter && (
              <>
                <TouchableOpacity
                  style={styles.actionRow}
                  activeOpacity={0.85}
                  onPress={() => navigation.navigate('StudentFilesTab')}
                >
                  <ChevronLeft size={18} color="#64748b" />
                  <View style={styles.actionTextCol}>
                    <Text style={styles.actionTitle}>الملفات والصور والفويسات</Text>
                    <Text style={styles.actionDesc}>الملازم والـ PDF والصور والتسجيلات الصوتية من معلمك</Text>
                  </View>
                  <View style={[styles.actionIconBox, { backgroundColor: 'rgba(59,130,246,0.16)' }]}>
                    <FolderOpen size={20} color="#60a5fa" />
                  </View>
                </TouchableOpacity>

                <TouchableOpacity
                  style={styles.actionRow}
                  activeOpacity={0.85}
                  onPress={() => navigation.navigate('StudentMessages')}
                >
                  <ChevronLeft size={18} color="#64748b" />
                  <View style={styles.actionTextCol}>
                    <Text style={styles.actionTitle}>الرسايل والاستفسارات</Text>
                    <Text style={styles.actionDesc}>رسايل المدرس لمجموعتك وإرسال استفسارك المباشر</Text>
                  </View>
                  <View style={[styles.actionIconBox, { backgroundColor: 'rgba(245,158,11,0.16)' }]}>
                    <MessageSquare size={20} color="#fbbf24" />
                  </View>
                </TouchableOpacity>
              </>
            )}

            <TouchableOpacity
              style={styles.actionRow}
              activeOpacity={0.85}
              onPress={() => navigation.navigate('StudentAttendanceTab')}
            >
              <ChevronLeft size={18} color="#64748b" />
              <View style={styles.actionTextCol}>
                <Text style={styles.actionTitle}>
                  {isCenter ? 'سجل حضور ودخول السنتر' : 'سجل الحضور والغياب'}
                </Text>
                <Text style={styles.actionDesc}>
                  {isCenter
                    ? 'متابعة تسجيلات الدخول والحصص داخل السنتر'
                    : 'متابعة كل حصصك والدورات أولاً بأول'}
                </Text>
              </View>
              <View style={[styles.actionIconBox, { backgroundColor: 'rgba(56,189,248,0.16)' }]}>
                <CalendarCheck size={20} color="#38bdf8" />
              </View>
            </TouchableOpacity>

            {!isCenter && (
              <TouchableOpacity
                style={styles.actionRow}
                activeOpacity={0.85}
                onPress={() => navigation.navigate('StudentGradesTab')}
              >
                <ChevronLeft size={18} color="#64748b" />
                <View style={styles.actionTextCol}>
                  <Text style={styles.actionTitle}>الدرجات والاختبارات</Text>
                  <Text style={styles.actionDesc}>نتائج الامتحانات وتقييم مستواك الدراسي</Text>
                </View>
                <View style={[styles.actionIconBox, { backgroundColor: 'rgba(16,185,129,0.16)' }]}>
                  <Award size={20} color="#34d399" />
                </View>
              </TouchableOpacity>
            )}
          </View>
        </ScrollView>
      </SafeAreaView>

      {activeStudentId ? (
        <StudentQrCardModal
          visible={qrVisible}
          cardData={{
            studentName,
            studentCode: activeSubject?.studentCode || child?.studentCode,
            gradeLevel: child?.gradeLevel,
            qrValue: (activeSubject as any)?.qrValue || child?.qrValue,
            teacherName: activeSubject?.teacherName,
            groupName: activeSubject?.groupName,
            centerName: activeSubject?.centerName,
          }}
          onClose={() => setQrVisible(false)}
        />
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#07152b' },
  loadingRoot: {
    flex: 1,
    backgroundColor: '#07152b',
    alignItems: 'center',
    justifyContent: 'center',
  },
  safe: { flex: 1 },
  scrollContent: {
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: 32,
    gap: spacing.md,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  greetingCol: { flex: 1, alignItems: 'flex-end' },
  greetingLabel: {
    fontFamily: typography.extraBold,
    fontSize: 22,
    color: '#ffffff',
  },
  greetingSub: {
    fontFamily: typography.medium,
    fontSize: 13,
    color: '#38bdf8',
    marginTop: 2,
  },
  qrChip: {
    flexDirection: 'row-reverse',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#38bdf8',
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 14,
  },
  qrChipText: {
    fontFamily: typography.bold,
    fontSize: 13,
    color: '#07152b',
  },
  teachersWrap: { marginTop: 2 },
  heroCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    backgroundColor: 'rgba(15, 41, 77, 0.85)',
    borderRadius: 20,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.28)',
  },
  heroIconWrap: {
    width: 58,
    height: 58,
    borderRadius: 16,
    backgroundColor: 'rgba(56, 189, 248, 0.14)',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(56, 189, 248, 0.3)',
  },
  heroTextCol: { flex: 1, alignItems: 'flex-end' },
  heroTitle: {
    fontFamily: typography.bold,
    fontSize: 16,
    color: '#ffffff',
  },
  heroMeta: {
    fontFamily: typography.medium,
    fontSize: 12,
    color: '#cbd5e1',
    marginTop: 2,
  },
  heroHint: {
    fontFamily: typography.regular,
    fontSize: 11,
    color: '#38bdf8',
    marginTop: 4,
  },
  statsRow: {
    flexDirection: 'row',
    gap: 12,
  },
  statCard: {
    flex: 1,
    backgroundColor: 'rgba(15, 41, 77, 0.72)',
    borderRadius: 18,
    padding: spacing.md,
    alignItems: 'flex-end',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
    gap: 6,
  },
  statIconBox: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statValue: {
    fontFamily: typography.extraBold,
    fontSize: 22,
    color: '#ffffff',
  },
  statLabel: {
    fontFamily: typography.regular,
    fontSize: 12,
    color: '#94a3b8',
  },
  sectionTitle: {
    fontFamily: typography.bold,
    fontSize: 16,
    color: '#f8fafc',
    textAlign: 'right',
    marginTop: 4,
  },
  actionsList: { gap: 10 },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: 'rgba(15, 41, 77, 0.72)',
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
  },
  actionIconBox: {
    width: 42,
    height: 42,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionTextCol: { flex: 1, alignItems: 'flex-end' },
  actionTitle: {
    fontFamily: typography.bold,
    fontSize: 14,
    color: '#ffffff',
  },
  actionDesc: {
    fontFamily: typography.regular,
    fontSize: 11.5,
    color: '#94a3b8',
    marginTop: 2,
    textAlign: 'right',
  },
});
