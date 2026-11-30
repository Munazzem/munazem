import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  TouchableWithoutFeedback,
  Keyboard,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import { AuthStackParamList } from '../../navigation/types';
import { colors } from '../../theme/colors';
import { textStyles } from '../../theme/typography';
import { spacing } from '../../theme/spacing';
import { Input } from '../../components/common/Input';
import { Button } from '../../components/common/Button';
import { AuthApi } from '../../api/auth.api';
import { queryClient } from '../../api/queryClient';
import { useAuthStore } from '../../store/auth.store';
import { showAlert } from '../../utils/alert.util';
import { KeyRound, ShieldCheck } from 'lucide-react-native';

type Props = NativeStackScreenProps<AuthStackParamList, 'ManualBarcode'>;

export const ManualBarcodeScreen: React.FC<Props> = ({ route, navigation }) => {
  const parentPhone = route.params?.parentPhone;
  const mode = route.params?.mode || 'parent';
  const [barcode, setBarcode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const insets = useSafeAreaInsets();
  const setSession = useAuthStore((state) => state.setSession);
  const setStudentSession = useAuthStore((state) => state.setStudentSession);
  const updateAccessToken = useAuthStore((state) => state.updateAccessToken);

  const handleVerify = async () => {
    const trimmed = barcode.trim();
    if (!trimmed) {
      setError('يرجى إدخال كود أو رمز بطاقة الطالب');
      return;
    }
    setError('');
    setLoading(true);

    try {
      if (mode === 'student') {
        const stuRes = await AuthApi.studentLoginByBarcode(trimmed);
        await setStudentSession({
          student: stuRes.student,
          accessToken: stuRes.token,
          refreshToken: stuRes.refreshToken,
        });
        return;
      }

      if (mode === 'student_add_card') {
        const addRes = await AuthApi.studentAddCard(trimmed);
        await updateAccessToken(addRes.token);
        queryClient.invalidateQueries({ queryKey: ['family-overview'] });
        showAlert('تمت الإضافة', 'تمت إضافة كارت المدرس إلى قائمة مدرسينك بنجاح', () => {
          navigation.goBack();
        });
        return;
      }

      const response = await AuthApi.verifyBarcode({
        barcode: trimmed,
        ...(parentPhone ? { parentPhone } : {}),
      });

      await setSession({
        parent: response.parent,
        accessToken: response.token,
        refreshToken: response.refreshToken,
        discoveredStudents: response.discoveredStudents || [],
      });

      if (response.discoveredStudents && response.discoveredStudents.length > 0) {
        navigation.replace('AutoDiscoveryConfirm', {
          discoveredStudents: response.discoveredStudents,
        });
      }
    } catch (err: any) {
      let msg = 'لم نتمكن من مطابقة الرمز. يرجى التأكد من الرمز والمحاولة مجدداً.';
      if (err?.response?.data?.message) {
        msg = err.response.data.message;
      } else if (!err?.response) {
        msg = 'تعذر الاتصال بالخادم. يرجى التأكد من اتصالك بالإنترنت والمحاولة مجدداً.';
      }

      if (err?.response?.status === 429) {
        showAlert('محاولات متكررة', msg, () => navigation.goBack(), 'حسناً');
        return;
      }

      showAlert('تعذر التحقق', msg);
    } finally {
      setLoading(false);
    }
  };

  const content = (
    <ScrollView
      contentContainerStyle={[
        styles.scrollContent,
        { paddingBottom: Math.max(insets.bottom, 24) + spacing.xl },
      ]}
      keyboardShouldPersistTaps="handled"
      showsVerticalScrollIndicator={false}
    >
      <View style={styles.topSection}>
        <View style={styles.header}>
          <Text style={styles.title}>إدخال رمز البطاقة يدوياً</Text>
          <Text style={styles.subtitle}>
            أدخل كود الطالب أو رقم الكارت المطبوع على بطاقة الطالب
          </Text>
        </View>

        <View style={styles.form}>
          <Input
            label="كود أو رمز الطالب"
            placeholder="مثال: 12A أو MNZ-XXXX-00001"
            value={barcode}
            onChangeText={(t) => {
              setBarcode(t);
              if (error) setError('');
            }}
            error={error}
            leftIcon={<KeyRound size={20} color={colors.textMuted} />}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="done"
            onSubmitEditing={handleVerify}
            autoFocus={Platform.OS !== 'web'}
          />

          <Button
            title="تحقق ودخول"
            onPress={handleVerify}
            loading={loading}
            size="lg"
            variant="primary"
            icon={<ShieldCheck size={20} color={colors.textInverse} />}
            style={styles.verifyBtn}
          />
        </View>
      </View>
    </ScrollView>
  );

  return (
    <SafeAreaView style={styles.safeArea}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={styles.container}
      >
        {Platform.OS === 'web' ? (
          content
        ) : (
          <TouchableWithoutFeedback onPress={Keyboard.dismiss}>
            {content}
          </TouchableWithoutFeedback>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.background,
  },
  container: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    paddingHorizontal: spacing.xl,
    paddingTop: spacing.lg,
  },
  topSection: {
    marginTop: spacing.md,
  },
  header: {
    marginBottom: spacing.xl,
  },
  title: {
    ...textStyles.h2,
    color: colors.text,
    textAlign: 'right',
  },
  subtitle: {
    ...textStyles.body,
    color: colors.textSecondary,
    textAlign: 'right',
    marginTop: spacing.xs,
  },
  form: {
    marginTop: spacing.md,
  },
  verifyBtn: {
    marginTop: spacing.sm,
  },
});
