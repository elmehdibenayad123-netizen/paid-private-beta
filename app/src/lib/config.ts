import { Platform } from 'react-native';

/**
 * API base. Web: the exported app is served by the same server as /v1 (one
 * origin), so the default is a relative base; an explicit EXPO_PUBLIC_API_URL
 * is honoured for development previews only. There is no localhost fallback
 * on the web: a staging export can never quietly point at a developer's port.
 * Native: the explicit URL, or the local development API (Android emulators
 * reach the host loopback at 10.0.2.2).
 */
const nativeFallback = Platform.OS === 'android' ? 'http://10.0.2.2:4410' : 'http://127.0.0.1:4410';
export const API_URL = (process.env.EXPO_PUBLIC_API_URL || (Platform.OS === 'web' ? '' : nativeFallback)).replace(/\/$/, '');
/** Web sessions are HttpOnly cookies set by the server; native apps hold a bearer secret in SecureStore. */
export const TRANSPORT: 'cookie' | 'bearer' = Platform.OS === 'web' ? 'cookie' : 'bearer';
