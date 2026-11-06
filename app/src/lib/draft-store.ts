import * as Crypto from 'expo-crypto';
import { DraftStore } from './drafts.ts';
import { deviceStorage } from './storage.ts';

export const drafts = new DraftStore(deviceStorage, Crypto.randomUUID);
