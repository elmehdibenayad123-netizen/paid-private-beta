import { Platform, Pressable } from 'react-native';
import { router, Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { SessionProvider } from '../lib/session.tsx';
import { Icon } from '../ui/Icon.tsx';
import { color, type } from '../ui/theme.ts';

/**
 * Web only: the stack header's Back control as a full 44×44 target (the default web
 * header button measured about 30px). It dispatches the same go-back navigation as
 * the default button, so the unsaved-changes guard still holds it. Native keeps the
 * platform back button, its label behaviour and its gestures.
 */
function WebHeaderBack() {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel="Go back" onPress={() => router.back()} hitSlop={4}
      style={({ pressed }) => ({ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', marginLeft: 4, opacity: pressed ? 0.7 : 1 })}>
      <Icon name="back" color={color.forest} />
    </Pressable>
  );
}
const webHeader = Platform.OS === 'web' ? { headerLeft: ({ canGoBack }: { canGoBack?: boolean }) => (canGoBack ? <WebHeaderBack /> : null) } : {};

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <SessionProvider>
        <StatusBar style="dark" />
        <Stack screenOptions={{
          headerTintColor: color.forest, headerStyle: { backgroundColor: color.canvas }, headerShadowVisible: false,
          headerTitleStyle: { ...type.heading, color: color.ink }, headerBackButtonDisplayMode: 'minimal', contentStyle: { backgroundColor: color.canvas },
          ...webHeader,
        }}>
          <Stack.Screen name="(customer)" options={{ headerShown: false, title: 'Home' }} />
          <Stack.Screen name="business" options={{ headerShown: false, title: 'Company' }} />
          <Stack.Screen name="sign-in" options={{ title: 'Sign in', presentation: 'modal' }} />
        </Stack>
      </SessionProvider>
    </SafeAreaProvider>
  );
}
