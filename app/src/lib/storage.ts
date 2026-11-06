import * as SecureStore from 'expo-secure-store';
import * as Crypto from 'expo-crypto';
import { Platform } from 'react-native';
import type { Storage } from './client.ts';

const PREFIX = 'paid-rebuild';
// Native: values are chunked into SecureStore; the manifest flips only after every chunk is written.
const CHUNK = 350;
const nativeStorage: Storage = {
  async get(key) {
    const manifest = await SecureStore.getItemAsync(`${PREFIX}.${key}.manifest`);
    if (!manifest) return null;
    const { version, count } = JSON.parse(manifest);
    if (typeof version !== 'string' || !Number.isInteger(count) || count < 1 || count > 1000) throw new Error('Invalid manifest');
    const parts = await Promise.all(Array.from({ length: count }, (_, i) => SecureStore.getItemAsync(`${PREFIX}.${key}.${version}.${i}`)));
    if (parts.some(p => p === null)) throw new Error('Incomplete record');
    return parts.join('');
  },
  async set(key, value) {
    const previous = await SecureStore.getItemAsync(`${PREFIX}.${key}.manifest`);
    const version = Crypto.randomUUID().replace(/-/g, '');
    const chars = Array.from(value), count = Math.max(1, Math.ceil(chars.length / CHUNK));
    if (count > 1000) throw new Error('Record too large');
    const opts = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
    for (let i = 0; i < count; i++) await SecureStore.setItemAsync(`${PREFIX}.${key}.${version}.${i}`, chars.slice(i * CHUNK, (i + 1) * CHUNK).join(''), opts);
    await SecureStore.setItemAsync(`${PREFIX}.${key}.manifest`, JSON.stringify({ version, count }), opts);
    if (previous) { const old = JSON.parse(previous); await Promise.all(Array.from({ length: old.count }, (_, i) => SecureStore.deleteItemAsync(`${PREFIX}.${key}.${old.version}.${i}`))).catch(() => {}); }
  },
  async remove(key) {
    const previous = await SecureStore.getItemAsync(`${PREFIX}.${key}.manifest`);
    await SecureStore.deleteItemAsync(`${PREFIX}.${key}.manifest`);
    if (previous) { const old = JSON.parse(previous); await Promise.all(Array.from({ length: old.count }, (_, i) => SecureStore.deleteItemAsync(`${PREFIX}.${key}.${old.version}.${i}`))).catch(() => {}); }
  },
};
// Web development preview only: localStorage so cold-reload recovery can be exercised.
// It is not a secure token store; a production web client needs httpOnly-cookie sessions.
const webStorage: Storage = {
  async get(key) { return globalThis.localStorage?.getItem(`${PREFIX}.${key}`) ?? null; },
  async set(key, value) { globalThis.localStorage?.setItem(`${PREFIX}.${key}`, value); },
  async remove(key) { globalThis.localStorage?.removeItem(`${PREFIX}.${key}`); },
};
export const deviceStorage: Storage = Platform.OS === 'web' ? webStorage : nativeStorage;
