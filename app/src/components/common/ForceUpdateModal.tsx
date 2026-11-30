import React, { useEffect, useState } from 'react';
import {
  Modal,
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Linking,
  Platform,
  AppState,
  BackHandler,
} from 'react-native';
import Constants from 'expo-constants';
import { AuthApi } from '../../api/auth.api';
import { MobileAppVersionConfig } from '../../types/auth.types';
import { typography } from '../../theme/typography';
import { spacing } from '../../theme/spacing';
import { DownloadCloud, ShieldAlert } from 'lucide-react-native';

function compareSemver(current: string, minimum: string): number {
  const a = (current || '0.0.0').split('.').map((n) => parseInt(n, 10) || 0);
  const b = (minimum || '0.0.0').split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const va = a[i] ?? 0;
    const vb = b[i] ?? 0;
    if (va < vb) return -1;
    if (va > vb) return 1;
  }
  return 0;
}

export const ForceUpdateModal: React.FC = () => {
  const [updateConfig, setUpdateConfig] = useState<MobileAppVersionConfig | null>(null);
  const [visible, setVisible] = useState(false);

  const checkVersion = async () => {
    if (Platform.OS === 'web') return;
    try {
      const config = await AuthApi.getAppVersionConfig();
      const currentVersion = Constants.expoConfig?.version || '1.0.0';
      if (config.forceUpdate && compareSemver(currentVersion, config.minVersion) < 0) {
        setUpdateConfig(config);
        setVisible(true);
      } else {
        setVisible(false);
      }
    } catch {
      // Fail open on network outage so offline users aren't locked out
    }
  };

  useEffect(() => {
    checkVersion();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        checkVersion();
      }
    });
    return () => sub.remove();
  }, []);

  // Block Android hardware back button while mandatory update modal is shown
  useEffect(() => {
    if (!visible) return;
    const backSub = BackHandler.addEventListener('hardwareBackPress', () => true);
    return () => backSub.remove();
  }, [visible]);

  if (!visible || !updateConfig) return null;

  const targetUrl =
    Platform.OS === 'ios' ? updateConfig.iosUpdateUrl : updateConfig.androidUpdateUrl;

  const handleUpdatePress = () => {
    if (targetUrl) {
      Linking.openURL(targetUrl).catch(() => {});
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={() => {}}>
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <View style={styles.iconCircle}>
            <ShieldAlert size={36} color="#0f4c81" strokeWidth={2.2} />
          </View>
          <Text style={styles.title}>{updateConfig.updateTitle || 'تحديث إجباري للتطبيق'}</Text>
          <Text style={styles.message}>
            {updateConfig.updateMessage ||
              'يرجى تحديث التطبيق الآن للاستفادة من التحديثات والمميزات الجديدة وضمان عمل التطبيق بشكل سليم.'}
          </Text>
          <View style={styles.versionBadge}>
            <Text style={styles.versionText}>الإصدار الجديد: {updateConfig.latestVersion}</Text>
          </View>
          <TouchableOpacity style={styles.button} activeOpacity={0.85} onPress={handleUpdatePress}>
            <DownloadCloud size={20} color="#ffffff" />
            <Text style={styles.buttonText}>تحديث التطبيق الآن</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(7, 21, 43, 0.92)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.lg,
  },
  card: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: '#ffffff',
    borderRadius: 24,
    padding: spacing.xl,
    alignItems: 'center',
  },
  iconCircle: {
    width: 72,
    height: 72,
    borderRadius: 36,
    backgroundColor: 'rgba(15, 76, 129, 0.1)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.md,
  },
  title: {
    fontFamily: typography.extraBold,
    fontSize: 20,
    color: '#0f172a',
    textAlign: 'center',
    marginBottom: spacing.sm,
  },
  message: {
    fontFamily: typography.regular,
    fontSize: 14,
    color: '#475569',
    textAlign: 'center',
    lineHeight: 22,
    marginBottom: spacing.md,
  },
  versionBadge: {
    backgroundColor: '#f1f5f9',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 999,
    marginBottom: spacing.lg,
  },
  versionText: {
    fontFamily: typography.bold,
    fontSize: 12,
    color: '#0f4c81',
  },
  button: {
    width: '100%',
    flexDirection: 'row-reverse',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#0f4c81',
    paddingVertical: 14,
    borderRadius: 16,
  },
  buttonText: {
    fontFamily: typography.bold,
    fontSize: 15,
    color: '#ffffff',
  },
});
