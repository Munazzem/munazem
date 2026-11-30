import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Switch,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { RootStackParamList } from '../../navigation/types';
import { useAuthStore } from '../../store/auth.store';
import { useActiveChild } from '../../hooks/useActiveChild';
import { StudentQrCardModal } from '../../components/common/StudentQrCardModal';
import { NotificationService } from '../../services/notification.service';
import { StorageService } from '../../services/storage.service';
import { AuthApi } from '../../api/auth.api';
import { confirmAction, showAlert } from '../../utils/alert.util';
import { colors } from '../../theme/colors';
import { typography } from '../../theme/typography';
import { spacing } from '../../theme/spacing';
import {
  QrCode,
  GraduationCap,
  CheckCircle2,
  PlusCircle,
  Bell,
  LogOut,
} from 'lucide-react-native';

export const StudentSettingsScreen: React.FC = () => {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { logout } = useAuthStore();
  const { child, subjects, activeSubject, activeStudentId, setSelectedSubjectId } = useActiveChild();

  const [qrVisible, setQrVisible] = useState(false);
  const [notificationsEnabled, setNotificationsEnabled] = useState(true);
  const [isToggling, setIsToggling] = useState(false);

  useEffect(() => {
    StorageService.getNotificationsEnabled().then(setNotificationsEnabled).catch(() => {});
  }, []);

  const handleToggleNotif = async (next: boolean) => {
    if (isToggling) return;
    setIsToggling(true);
    try {
      if (next) {
        const granted = await NotificationService.requestPermission();
        if (!granted) {
          showAlert('إذن الإشعارات', 'يرجى تفعيل الإشعارات من إعدادات الجهاز');
          return;
        }
        const token = await NotificationService.getPushToken();
        if (token) await AuthApi.registerDeviceToken(token, 'student').catch(() => {});
        await StorageService.setNotificationsEnabled(true);
        setNotificationsEnabled(true);
      } else {
        await StorageService.setNotificationsEnabled(false);
        setNotificationsEnabled(false);
        await AuthApi.unregisterDeviceToken('student').catch(() => {});
      }
    } finally {
      setIsToggling(false);
    }
  };

  const handleLogout = () => {
    confirmAction({
      title: 'تسجيل الخروج',
      message: 'هل تريد تسجيل الخروج والعودة لشاشة اختيار الدور؟',
      isDestructive: true,
      onConfirm: async () => {
        await logout();
      },
    });
  };

  return (
    <View style={styles.root}>
      <SafeAreaView style={styles.safe} edges={['top']}>
        <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
          <Text style={styles.headerTitle}>الإعدادات</Text>

          {/* Student Profile + QR Card Button */}
          <View style={styles.profileCard}>
            <View style={styles.profileInfo}>
              <Text style={styles.studentName}>{child?.studentName || 'حساب الطالب'}</Text>
              {child?.gradeLevel ? <Text style={styles.studentMeta}>{child.gradeLevel}</Text> : null}
              {activeSubject?.studentCode ? (
                <Text style={styles.studentMeta}>كود الطالب: {activeSubject.studentCode}</Text>
              ) : null}
            </View>
            <TouchableOpacity
              style={styles.qrBtn}
              activeOpacity={0.85}
              onPress={() => setQrVisible(true)}
            >
              <QrCode size={20} color="#ffffff" />
              <Text style={styles.qrBtnText}>عرض كارتي</Text>
            </TouchableOpacity>
          </View>

          {/* "مدرسيني" — Switch between teachers & add another card */}
          <View style={styles.sectionCard}>
            <View style={styles.sectionHeader}>
              <GraduationCap size={20} color={colors.primary} />
              <Text style={styles.sectionTitle}>مدرسيني</Text>
            </View>
            <Text style={styles.sectionDesc}>
              اختر المدرس لعرض حضورك ودرجاتك وملفاتك ورسايلك الخاصة به
            </Text>

            <View style={styles.teachersList}>
              {subjects.map((subj) => {
                const isActive = subj.studentId === activeStudentId;
                return (
                  <TouchableOpacity
                    key={subj.studentId}
                    style={[styles.teacherRow, isActive && styles.teacherRowActive]}
                    activeOpacity={0.8}
                    onPress={() => setSelectedSubjectId(subj.studentId)}
                  >
                    {isActive ? <CheckCircle2 size={20} color={colors.primary} /> : <View style={styles.radioCircle} />}
                    <View style={styles.teacherInfo}>
                      <Text style={styles.teacherName}>{subj.teacherName}</Text>
                      <Text style={styles.teacherSub}>
                        {subj.subject} • {subj.groupName}
                      </Text>
                    </View>
                  </TouchableOpacity>
                );
              })}
            </View>

            <TouchableOpacity
              style={styles.addCardBtn}
              activeOpacity={0.85}
              onPress={() => navigation.navigate('BarcodeScanner', { mode: 'student_add_card' })}
            >
              <PlusCircle size={18} color={colors.primary} />
              <Text style={styles.addCardText}>إضافة كارت مدرس آخر</Text>
            </TouchableOpacity>
          </View>

          {/* Notifications Toggle */}
          <View style={styles.sectionCard}>
            <View style={styles.notifRow}>
              <Switch
                value={notificationsEnabled}
                onValueChange={handleToggleNotif}
                trackColor={{ false: '#cbd5e1', true: colors.primary }}
              />
              <View style={styles.notifTextWrap}>
                <View style={styles.sectionHeader}>
                  <Bell size={18} color={colors.primary} />
                  <Text style={styles.sectionTitle}>إشعارات الامتحانات والملفات</Text>
                </View>
                <Text style={styles.sectionDesc}>تنبيه فوري عند رفع ملفات أو ظهور نتائج الامتحانات</Text>
              </View>
            </View>
          </View>

          {/* Logout */}
          <TouchableOpacity style={styles.logoutBtn} activeOpacity={0.85} onPress={handleLogout}>
            <LogOut size={18} color="#dc2626" />
            <Text style={styles.logoutText}>تسجيل الخروج / تبديل الدور</Text>
          </TouchableOpacity>
        </ScrollView>
      </SafeAreaView>

      {activeStudentId ? (
        <StudentQrCardModal
          visible={qrVisible}
          cardData={{
            studentName: child?.studentName || 'الطالب',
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
  root: { flex: 1, backgroundColor: colors.background },
  safe: { flex: 1 },
  scrollContent: { padding: spacing.lg, gap: spacing.md, paddingBottom: 40 },
  headerTitle: {
    fontFamily: typography.extraBold,
    fontSize: 22,
    color: colors.text,
    textAlign: 'right',
    marginBottom: 4,
  },
  profileCard: {
    backgroundColor: '#07152b',
    borderRadius: 20,
    padding: spacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  profileInfo: { flex: 1, alignItems: 'flex-end' },
  studentName: { fontFamily: typography.extraBold, fontSize: 18, color: '#ffffff' },
  studentMeta: { fontFamily: typography.regular, fontSize: 12, color: '#94a3b8', marginTop: 2 },
  qrBtn: {
    flexDirection: 'row-reverse',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#0284c7',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 14,
  },
  qrBtnText: { fontFamily: typography.bold, fontSize: 13, color: '#ffffff' },
  sectionCard: {
    backgroundColor: '#ffffff',
    borderRadius: 18,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    gap: 10,
  },
  sectionHeader: { flexDirection: 'row-reverse', alignItems: 'center', gap: 8 },
  sectionTitle: { fontFamily: typography.bold, fontSize: 15, color: colors.text },
  sectionDesc: { fontFamily: typography.regular, fontSize: 12, color: colors.textSecondary, textAlign: 'right' },
  teachersList: { gap: 8 },
  teacherRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#e2e8f0',
    backgroundColor: '#f8fafc',
  },
  teacherRowActive: {
    borderColor: colors.primary,
    backgroundColor: '#eff6ff',
  },
  teacherInfo: { flex: 1, alignItems: 'flex-end', marginLeft: 10 },
  teacherName: { fontFamily: typography.bold, fontSize: 14, color: colors.text },
  teacherSub: { fontFamily: typography.regular, fontSize: 12, color: colors.textSecondary, marginTop: 2 },
  radioCircle: { width: 18, height: 18, borderRadius: 9, borderWidth: 1.5, borderColor: '#cbd5e1' },
  addCardBtn: {
    flexDirection: 'row-reverse',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: colors.primary,
    backgroundColor: 'rgba(15, 76, 129, 0.05)',
  },
  addCardText: { fontFamily: typography.bold, fontSize: 13, color: colors.primary },
  notifRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 },
  notifTextWrap: { flex: 1, alignItems: 'flex-end' },
  logoutBtn: {
    flexDirection: 'row-reverse',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#fef2f2',
    borderWidth: 1,
    borderColor: '#fecaca',
    paddingVertical: 14,
    borderRadius: 16,
    marginTop: 8,
  },
  logoutText: { fontFamily: typography.bold, fontSize: 14, color: '#dc2626' },
});
