import type { PlatformConfig } from 'homebridge';

export interface ABShutterPlatformConfig extends PlatformConfig {
  name?: string;
  deviceNamePrefix?: string;
  autoDiscover?: boolean;
  scanIntervalSeconds?: number;
  buttonDebounceMs?: number;
  triggerKeyCodes?: number[];
  ignoredDeviceIds?: string[];
  devices?: KnownDeviceConfig[];
}

export interface KnownDeviceConfig {
  id: string;
  name?: string;
}

export interface ShutterDeviceContext {
  deviceId: string;
  displayName: string;
  address?: string;
  lastSeen?: string;
}
