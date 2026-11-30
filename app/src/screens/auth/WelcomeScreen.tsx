import React from 'react';
import {
  View, Text, StyleSheet, TouchableOpacity,
  StatusBar, Dimensions, ScrollView,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { NativeStackScreenProps } from '@react-navigation/native-stack';
import Svg, { Path, Defs, LinearGradient as SvgGrad, Stop, Circle, Rect } from 'react-native-svg';
import { AuthStackParamList } from '../../navigation/types';
import { typography } from '../../theme/typography';
import { spacing } from '../../theme/spacing';
import {
  GraduationCap,
  ArrowLeft,
  ShieldCheck,
  CalendarCheck,
  TrendingUp,
  WalletCards,
} from 'lucide-react-native';

const { width: W, height: H } = Dimensions.get('window');

type Props = NativeStackScreenProps<AuthStackParamList, 'Welcome'>;

const Background: React.FC = () => (
  <View style={StyleSheet.absoluteFillObject} pointerEvents="none">
    <Svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} style={StyleSheet.absoluteFillObject}>
      <Defs>
        <SvgGrad id="bg" x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0%" stopColor="#081529" />
          <Stop offset="45%" stopColor="#0b1f3a" />
          <Stop offset="100%" stopColor="#061020" />
        </SvgGrad>
        <SvgGrad id="orb" x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0%" stopColor="#38bdf8" stopOpacity="0.22" />
          <Stop offset="100%" stopColor="#0284c7" stopOpacity="0" />
        </SvgGrad>
        <SvgGrad id="wave" x1="0" y1="0" x2="1" y2="1">
          <Stop offset="0%" stopColor="#0e3d73" stopOpacity="0.75" />
          <Stop offset="100%" stopColor="#082347" stopOpacity="0.55" />
        </SvgGrad>
      </Defs>
      <Rect width={W} height={H} fill="url(#bg)" />
      <Circle cx={W * 0.85} cy={H * 0.16} r={170} fill="url(#orb)" />
      <Circle cx={W * 0.1} cy={H * 0.58} r={130} fill="url(#orb)" />
      <Path
        d={`M 0 ${H * 0.72} C ${W * 0.3} ${H * 0.66}, ${W * 0.7} ${H * 0.78}, ${W} ${H * 0.7} L ${W} ${H} L 0 ${H} Z`}
        fill="url(#wave)"
      />
    </Svg>
  </View>
);

const FEATURES = [
  {
    icon: CalendarCheck,
    title: 'حضور وغياب لحظي',
    desc: 'متابعة دقيقة لكل حصة فور تسجيلها بالسنتر',
    color: '#38bdf8',
    bg: 'rgba(56,189,248,0.14)',
    border: 'rgba(56,189,248,0.28)',
  },
  {
    icon: TrendingUp,
    title: 'درجات وتقارير دورية',
    desc: 'نتائج الاختبارات والكويزات ومستوى التحصيل أولاً بأول',
    color: '#34d399',
    bg: 'rgba(52,211,153,0.14)',
    border: 'rgba(52,211,153,0.28)',
  },
  {
    icon: WalletCards,
    title: 'متابعة الاشتراكات بوضوح',
    desc: 'تفاصيل الدورات والمدفوعات والمتبقي بدقة متناهية',
    color: '#fbbf24',
    bg: 'rgba(251,191,36,0.14)',
    border: 'rgba(251,191,36,0.28)',
  },
];

export const WelcomeScreen: React.FC<Props> = ({ navigation }) => (
  <View style={s.root}>
    <StatusBar barStyle="light-content" backgroundColor="#081529" />
    <Background />
    <SafeAreaView style={s.safe}>
      <ScrollView
        contentContainerStyle={s.scrollContent}
        showsVerticalScrollIndicator={false}
        bounces={false}
      >
        <View style={s.body}>

          {/* Clean Brand Emblem */}
          <View style={s.logoWrap}>
            <View style={s.logoBadge}>
              <GraduationCap size={34} color="#38bdf8" strokeWidth={2.2} />
            </View>
          </View>

          <Text style={s.appName}>مُنظَّم</Text>
          <Text style={s.tagline}>كل تفاصيل ابنك التعليمية في مكان واحد</Text>
          <Text style={s.desc}>
            منظومة متكاملة لمتابعة مسيرة ابنك الدراسية مع السنتر بكل دقة ويسر
          </Text>

          {/* Features without any emojis - sleek vector badges */}
          <View style={s.features}>
            {FEATURES.map((f, i) => {
              const Icon = f.icon;
              return (
                <View key={i} style={s.featureRow}>
                  <View style={[s.featureIconBox, { backgroundColor: f.bg, borderColor: f.border }]}>
                    <Icon size={20} color={f.color} strokeWidth={2.2} />
                  </View>
                  <View style={s.featureTextCol}>
                    <Text style={s.featureTitle}>{f.title}</Text>
                    <Text style={s.featureDesc}>{f.desc}</Text>
                  </View>
                </View>
              );
            })}
          </View>
        </View>

        {/* CTA Footer: Role Selection */}
        <View style={s.footer}>
          <TouchableOpacity
            style={s.btn}
            activeOpacity={0.88}
            onPress={() => navigation.navigate('LoginChoice')}
          >
            <ArrowLeft size={20} color="#081529" strokeWidth={2.6} />
            <Text style={s.btnText}>أنا ولي أمر</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              s.btn,
              {
                backgroundColor: 'rgba(56,189,248,0.14)',
                borderWidth: 1.5,
                borderColor: 'rgba(56,189,248,0.45)',
              },
            ]}
            activeOpacity={0.88}
            onPress={() => navigation.navigate('BarcodeScanner', { mode: 'student' })}
          >
            <GraduationCap size={20} color="#38bdf8" strokeWidth={2.4} />
            <Text style={[s.btnText, { color: '#f8fafc' }]}>أنا طالب (مسح الكارت)</Text>
          </TouchableOpacity>

          <View style={s.trust}>
            <ShieldCheck size={14} color="#38bdf8" />
            <Text style={s.trustText}>نظام مشفر وآمن لأولياء الأمور والطلاب</Text>
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  </View>
);

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#081529' },
  safe: { flex: 1 },
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.md,
    paddingBottom: spacing.md,
  },
  body: { alignItems: 'center', justifyContent: 'center', paddingTop: spacing.xs },

  // Logo
  logoWrap: { marginBottom: spacing.sm },
  logoBadge: {
    width: 68,
    height: 68,
    borderRadius: 20,
    backgroundColor: '#0d284d',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(56,189,248,0.28)',
  },

  // Brand Titles
  appName: {
    fontFamily: typography.extraBold,
    fontSize: 34,
    color: '#ffffff',
    textAlign: 'center',
    letterSpacing: 0.5,
    textShadowColor: 'rgba(56,189,248,0.45)',
    textShadowOffset: { width: 0, height: 2 },
    textShadowRadius: 14,
    marginBottom: 2,
  },
  tagline: {
    fontFamily: typography.bold,
    fontSize: 15,
    color: '#38bdf8',
    textAlign: 'center',
    marginBottom: 4,
  },
  desc: {
    fontFamily: typography.regular,
    fontSize: 12.5,
    color: '#94a3b8',
    textAlign: 'center',
    lineHeight: 18,
    marginBottom: spacing.md,
    paddingHorizontal: spacing.sm,
  },

  // Features List
  features: {
    gap: 8,
    alignSelf: 'stretch',
    paddingHorizontal: spacing.xs,
  },
  featureRow: {
    flexDirection: 'row-reverse',
    alignItems: 'center',
    gap: spacing.md,
    backgroundColor: 'rgba(15,41,77,0.72)',
    borderRadius: 14,
    paddingHorizontal: spacing.md,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: 'rgba(56,189,248,0.16)',
  },
  featureIconBox: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
  featureTextCol: {
    flex: 1,
    alignItems: 'flex-end',
  },
  featureTitle: {
    fontFamily: typography.bold,
    fontSize: 14,
    color: '#ffffff',
    marginBottom: 2,
    textAlign: 'right',
  },
  featureDesc: {
    fontFamily: typography.regular,
    fontSize: 11,
    color: '#94a3b8',
    textAlign: 'right',
    lineHeight: 16,
  },

  // CTA Footer
  footer: {
    paddingBottom: spacing.sm,
    paddingTop: spacing.md,
    gap: 10,
  },
  btn: {
    backgroundColor: '#38bdf8',
    borderRadius: 15,
    paddingVertical: 14,
    flexDirection: 'row-reverse',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.sm,
    shadowColor: '#38bdf8',
    shadowOpacity: 0.4,
    shadowRadius: 14,
    elevation: 6,
  },
  btnText: {
    fontFamily: typography.bold,
    fontSize: 16,
    color: '#081529',
  },
  trust: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingTop: 2,
  },
  trustText: {
    fontFamily: typography.regular,
    fontSize: 12,
    color: '#64748b',
  },
});

