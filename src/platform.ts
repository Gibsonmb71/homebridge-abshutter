import type {
  API,
  Characteristic as HomebridgeCharacteristic,
  DynamicPlatformPlugin,
  Logging,
  PlatformAccessory,
  Service as HomebridgeService,
} from 'homebridge';

import { Bluetoothctl, normalizeBluetoothId, type BluetoothDevice } from './bluetoothctl';
import type { ABShutterPlatformConfig, KnownDeviceConfig, ShutterDeviceContext } from './config';
import { LinuxInputWatcher } from './linuxInputWatcher';
import { ABShutterPlatformAccessory } from './platformAccessory';
import {
  DEFAULT_BUTTON_DEBOUNCE_MS,
  DEFAULT_DEVICE_NAME_PREFIX,
  DEFAULT_SCAN_INTERVAL_SECONDS,
  DEFAULT_TRIGGER_KEY_CODES,
  PLATFORM_NAME,
  PLUGIN_NAME,
} from './settings';

export class ABShutterPlatform implements DynamicPlatformPlugin {
  public readonly Service: typeof HomebridgeService;
  public readonly Characteristic: typeof HomebridgeCharacteristic;

  private readonly cachedAccessories = new Map<string, PlatformAccessory<ShutterDeviceContext>>();
  private readonly liveAccessories = new Map<string, ABShutterPlatformAccessory>();
  private readonly lastButtonEvents = new Map<string, number>();
  private readonly deviceNamePrefix: string;
  private readonly autoDiscover: boolean;
  private readonly scanIntervalMs: number;
  private readonly buttonDebounceMs: number;
  private readonly ignoredDeviceIds: Set<string>;
  private readonly knownDevices: Map<string, KnownDeviceConfig>;
  private readonly triggerKeyCodes: Set<number>;
  private readonly bluetoothctl: Bluetoothctl;
  private readonly inputWatcher: LinuxInputWatcher;

  constructor(
    public readonly log: Logging,
    config: ABShutterPlatformConfig,
    public readonly api: API,
  ) {
    this.Service = api.hap.Service;
    this.Characteristic = api.hap.Characteristic;

    this.deviceNamePrefix = config.deviceNamePrefix ?? DEFAULT_DEVICE_NAME_PREFIX;
    this.autoDiscover = config.autoDiscover ?? true;
    this.scanIntervalMs = Math.max(config.scanIntervalSeconds ?? DEFAULT_SCAN_INTERVAL_SECONDS, 10) * 1000;
    this.buttonDebounceMs = Math.max(config.buttonDebounceMs ?? DEFAULT_BUTTON_DEBOUNCE_MS, 100);
    this.ignoredDeviceIds = new Set((config.ignoredDeviceIds ?? []).map(normalizeBluetoothId));
    this.knownDevices = new Map((config.devices ?? []).map((device) => [normalizeBluetoothId(device.id), device]));
    this.triggerKeyCodes = new Set(config.triggerKeyCodes ?? DEFAULT_TRIGGER_KEY_CODES);
    this.bluetoothctl = new Bluetoothctl(this.log, this.deviceNamePrefix, (device) => this.handleDiscoveredDevice(device, true));
    this.inputWatcher = new LinuxInputWatcher(
      this.log,
      this.deviceNamePrefix,
      this.triggerKeyCodes,
      this.scanIntervalMs,
      (device) => this.handleDiscoveredDevice(device, false),
      (deviceId, keyCode) => this.handleButtonPress(deviceId, keyCode),
    );

    api.on('didFinishLaunching', () => {
      this.log.info('AB Shutter platform ready. Watching for devices named "%s..."', this.deviceNamePrefix);
      this.registerConfiguredAccessories();
      this.bluetoothctl.start();
      this.inputWatcher.start();
    });

    api.on('shutdown', () => {
      this.bluetoothctl.stop();
      this.inputWatcher.stop();
    });
  }

  public configureAccessory(accessory: PlatformAccessory): void {
    const context = accessory.context as Partial<ShutterDeviceContext>;
    if (!context.deviceId) {
      this.log.warn('Ignoring cached AB Shutter accessory without a device id: %s', accessory.displayName);
      return;
    }

    const typedAccessory = accessory as PlatformAccessory<ShutterDeviceContext>;
    const deviceId = normalizeBluetoothId(context.deviceId);
    typedAccessory.context.deviceId = deviceId;
    typedAccessory.context.displayName = context.displayName || accessory.displayName;
    this.cachedAccessories.set(accessory.UUID, typedAccessory);
    this.liveAccessories.set(deviceId, new ABShutterPlatformAccessory(this, typedAccessory));
    this.log.info('Restored cached AB Shutter accessory: %s (%s)', typedAccessory.context.displayName, deviceId);
  }

  private handleDiscoveredDevice(device: BluetoothDevice, shouldPair: boolean): void {
    const deviceId = normalizeBluetoothId(device.id);
    if (this.ignoredDeviceIds.has(deviceId)) {
      return;
    }

    const configuredDevice = this.knownDevices.get(deviceId);
    if (!this.autoDiscover && !configuredDevice && !this.liveAccessories.has(deviceId)) {
      this.log.debug('Ignoring unconfigured AB Shutter device %s (%s).', device.name, deviceId);
      return;
    }

    const displayName = configuredDevice?.name || this.displayNameFor(deviceId, device.name);
    const accessory = this.ensureAccessory(deviceId, displayName);
    accessory.context.lastSeen = new Date().toISOString();
    this.liveAccessories.get(deviceId)?.updateName(displayName);

    if (shouldPair) {
      this.bluetoothctl.queuePairAndConnect({ id: deviceId, name: device.name });
    }
  }

  private ensureAccessory(deviceId: string, displayName: string): PlatformAccessory<ShutterDeviceContext> {
    const uuid = this.api.hap.uuid.generate(`${PLUGIN_NAME}:${deviceId}`);
    const cached = this.cachedAccessories.get(uuid);

    if (cached) {
      cached.context.displayName = displayName;
      return cached;
    }

    const accessory = new this.api.platformAccessory<ShutterDeviceContext>(displayName, uuid);
    accessory.context.deviceId = deviceId;
    accessory.context.displayName = displayName;
    accessory.context.address = deviceId;

    this.cachedAccessories.set(uuid, accessory);
    this.liveAccessories.set(deviceId, new ABShutterPlatformAccessory(this, accessory));
    this.api.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory]);
    this.log.info('Added AB Shutter accessory: %s (%s)', displayName, deviceId);

    return accessory;
  }

  private registerConfiguredAccessories(): void {
    for (const [deviceId, device] of this.knownDevices) {
      const displayName = device.name || this.displayNameFor(deviceId);
      this.ensureAccessory(deviceId, displayName);
    }
  }

  private handleButtonPress(rawDeviceId: string, keyCode: number): void {
    const deviceId = normalizeBluetoothId(rawDeviceId);
    const now = Date.now();
    const lastEvent = this.lastButtonEvents.get(deviceId) ?? 0;
    if (now - lastEvent < this.buttonDebounceMs) {
      return;
    }

    this.lastButtonEvents.set(deviceId, now);
    this.log.debug('Detected AB Shutter key code %d from %s.', keyCode, deviceId);
    this.liveAccessories.get(deviceId)?.triggerSinglePress();
  }

  private displayNameFor(deviceId: string, advertisedName = DEFAULT_DEVICE_NAME_PREFIX): string {
    const suffix = deviceId.replaceAll(':', '').slice(-6).toUpperCase();
    return `${advertisedName} ${suffix}`;
  }
}
