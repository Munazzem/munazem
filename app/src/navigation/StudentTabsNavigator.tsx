import React from 'react';
import { View, StyleSheet, Platform } from 'react-native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { StudentTabsParamList } from './types';
import { StudentHomeScreen } from '../screens/student/StudentHomeScreen';
import { AttendanceScreen } from '../screens/attendance/AttendanceScreen';
import { GradesScreen } from '../screens/grades/GradesScreen';
import { StudentFilesScreen } from '../screens/student/StudentFilesScreen';
import { StudentSettingsScreen } from '../screens/student/StudentSettingsScreen';
import { typography } from '../theme/typography';
import { Home, CalendarCheck, Award, FolderOpen, Settings } from 'lucide-react-native';

const Tab = createBottomTabNavigator<StudentTabsParamList>();
const TAB_HEIGHT = 66;

interface TabIconProps {
  Icon: React.ComponentType<{ size: number; color: string; strokeWidth?: number }>;
  focused: boolean;
}

const TabIcon: React.FC<TabIconProps> = ({ Icon, focused }) => (
  <View style={[styles.iconContainer, focused && styles.iconContainerActive]}>
    <Icon
      size={20}
      color={focused ? '#38bdf8' : '#64748b'}
      strokeWidth={focused ? 2.4 : 1.8}
    />
  </View>
);

const CenterHomeIcon: React.FC<{ focused: boolean }> = ({ focused }) => (
  <View style={styles.centerSlot}>
    <View style={[styles.centerOuterRing, focused && styles.centerOuterRingActive]}>
      <View style={[styles.centerCircle, focused && styles.centerCircleActive]}>
        <Home
          size={24}
          color={focused ? '#0284c7' : '#07152b'}
          strokeWidth={focused ? 2.6 : 2.2}
        />
      </View>
    </View>
  </View>
);

export const StudentTabsNavigator: React.FC = () => {
  const insets = useSafeAreaInsets();
  const bottomPadding = Math.max(insets.bottom, Platform.OS === 'android' ? 14 : 10);
  const tabHeight = TAB_HEIGHT + bottomPadding;

  return (
    <Tab.Navigator
      initialRouteName="StudentHomeTab"
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: '#38bdf8',
        tabBarInactiveTintColor: '#94a3b8',
        tabBarStyle: {
          backgroundColor: '#07152b',
          borderTopColor: 'rgba(255, 255, 255, 0.08)',
          borderTopWidth: 1,
          height: tabHeight,
          paddingBottom: bottomPadding,
          paddingTop: 8,
          overflow: 'visible',
          shadowColor: '#000000',
          shadowOffset: { width: 0, height: -6 },
          shadowOpacity: 0.35,
          shadowRadius: 16,
          elevation: 16,
        },
        tabBarLabelStyle: {
          fontFamily: typography.bold,
          fontSize: 10.5,
          marginTop: 2,
          paddingBottom: 2,
        },
      }}
    >
      <Tab.Screen
        name="StudentAttendanceTab"
        component={AttendanceScreen}
        options={{
          tabBarLabel: 'الحضور',
          tabBarIcon: ({ focused }) => <TabIcon Icon={CalendarCheck} focused={focused} />,
        }}
      />
      <Tab.Screen
        name="StudentGradesTab"
        component={GradesScreen}
        options={{
          tabBarLabel: 'الدرجات',
          tabBarIcon: ({ focused }) => <TabIcon Icon={Award} focused={focused} />,
        }}
      />
      <Tab.Screen
        name="StudentHomeTab"
        component={StudentHomeScreen}
        options={{
          tabBarLabel: 'الرئيسية',
          tabBarIcon: ({ focused }) => <CenterHomeIcon focused={focused} />,
        }}
      />
      <Tab.Screen
        name="StudentFilesTab"
        component={StudentFilesScreen}
        options={{
          tabBarLabel: 'الملفات',
          tabBarIcon: ({ focused }) => <TabIcon Icon={FolderOpen} focused={focused} />,
        }}
      />
      <Tab.Screen
        name="StudentSettingsTab"
        component={StudentSettingsScreen}
        options={{
          tabBarLabel: 'الإعدادات',
          tabBarIcon: ({ focused }) => <TabIcon Icon={Settings} focused={focused} />,
        }}
      />
    </Tab.Navigator>
  );
};

const styles = StyleSheet.create({
  iconContainer: {
    width: 42,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconContainerActive: {
    backgroundColor: 'rgba(56, 189, 248, 0.16)',
  },
  centerSlot: {
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: -28,
  },
  centerOuterRing: {
    width: 62,
    height: 62,
    borderRadius: 31,
    backgroundColor: '#07152b',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 0.1)',
  },
  centerOuterRingActive: {
    borderColor: 'rgba(56, 189, 248, 0.55)',
  },
  centerCircle: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: '#ffffff',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 10,
  },
  centerCircleActive: {
    shadowColor: '#38bdf8',
    shadowOpacity: 0.55,
    shadowRadius: 14,
    elevation: 12,
  },
});
