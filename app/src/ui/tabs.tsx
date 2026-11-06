import { Platform, Text } from 'react-native';
import { Icon, type IconName } from './Icon.tsx';
import { color, type } from './theme.ts';

export const tabOptions = {
  headerShown: false,
  tabBarActiveTintColor: color.forest,
  tabBarInactiveTintColor: color.muted,
  // Auto height: with large text the bar grows to fit wrapped labels instead of clipping them.
  tabBarStyle: { backgroundColor: color.surface, borderTopColor: color.line, minHeight: 64, height: 'auto' as const, paddingTop: 6, paddingBottom: 6 },
  tabBarItemStyle: { paddingHorizontal: 2, minWidth: 0, height: 'auto' as const },
  tabBarAllowFontScaling: true,
  tabBarHideOnKeyboard: true,
};
export const tabIcon = (name: IconName) => function TabIcon({ focused }: { focused: boolean }) {
  return <Icon name={name} color={focused ? color.forest : color.muted} strokeWidth={focused ? 2.2 : 1.7} />;
};
/**
 * Labels keep full text scaling and wrap inside their own tab (breaking a long
 * word if it cannot fit), so neighbouring labels never overlap.
 */
export const tabLabel = ({ children, color: c, focused }: { children: string; color: string; focused: boolean }) => (
  <Text allowFontScaling
    style={[type.tiny, { color: c, fontWeight: focused ? '800' : '600', maxWidth: '100%', alignSelf: 'stretch', textAlign: 'center' },
      Platform.OS === 'web' ? ({ overflowWrap: 'anywhere', wordBreak: 'break-word' } as object) : null]}>{children}</Text>
);
