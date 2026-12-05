import { config } from '../config/env.js';
import { CloudHybridStore } from './cloudHybridStore.js';
import { LocalEmulatorStore } from './localEmulatorStore.js';

let instance = null;

export function getDataStore() {
  if (!instance) {
    instance = config.resolvedMode === 'cloud'
      ? new CloudHybridStore()
      : new LocalEmulatorStore();
  }
  return instance;
}

export function resetDataStoreForTests(customStore = null) {
  instance = customStore;
}
