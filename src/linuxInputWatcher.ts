import { createReadStream, existsSync, readFileSync, type ReadStream } from 'node:fs';

import type { Logging } from 'homebridge';

import { normalizeBluetoothId, type BluetoothDevice } from './bluetoothctl';

const INPUT_DEVICES_PATH = '/proc/bus/input/devices';
const EVENT_DEVICE_DIR = '/dev/input';
const EV_KEY = 1;
const KEY_PRESS = 1;

interface InputDevice {
  id: string;
  name: string;
  eventPath: string;
}

interface EventStreamState {
  stream: ReadStream;
  remainder: Buffer;
}

export class LinuxInputWatcher {
  private readonly streams = new Map<string, EventStreamState>();
  private pollTimer?: NodeJS.Timeout;
  private readonly eventSize = process.arch === 'arm' || process.arch === 'ia32' ? 16 : 24;
  private readonly eventTypeOffset = this.eventSize === 16 ? 8 : 16;

  constructor(
    private readonly log: Logging,
    private readonly deviceNamePrefix: string,
    private readonly triggerKeyCodes: Set<number>,
    private readonly pollIntervalMs: number,
    private readonly onDevice: (device: BluetoothDevice) => void,
    private readonly onButtonPress: (deviceId: string, keyCode: number) => void,
  ) {
  }

  public start(): void {
    if (process.platform !== 'linux') {
      this.log.warn('Linux input watching is only supported on Linux. This host is %s.', process.platform);
      return;
    }

    this.poll();
    this.pollTimer = setInterval(() => this.poll(), this.pollIntervalMs);
  }

  public stop(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = undefined;
    }

    for (const state of this.streams.values()) {
      state.stream.destroy();
    }

    this.streams.clear();
  }

  private poll(): void {
    let devices: InputDevice[];
    try {
      devices = readInputDevices(this.deviceNamePrefix);
    } catch (error) {
      this.log.warn('Unable to read %s: %s', INPUT_DEVICES_PATH, formatError(error));
      return;
    }

    for (const device of devices) {
      this.onDevice({ id: device.id, name: device.name });
      this.openEventStream(device);
    }
  }

  private openEventStream(device: InputDevice): void {
    if (this.streams.has(device.eventPath)) {
      return;
    }

    if (!existsSync(device.eventPath)) {
      this.log.debug('Input event path does not exist yet: %s', device.eventPath);
      return;
    }

    const stream = createReadStream(device.eventPath, { highWaterMark: this.eventSize * 8 });
    const state: EventStreamState = { stream, remainder: Buffer.alloc(0) };
    this.streams.set(device.eventPath, state);

    stream.on('data', (chunk) => {
      if (Buffer.isBuffer(chunk)) {
        this.handleEventData(device, state, chunk);
      }
    });
    stream.on('error', (error) => {
      this.streams.delete(device.eventPath);
      this.log.warn('Unable to read %s for %s: %s', device.eventPath, device.name, error.message);
    });
    stream.on('close', () => {
      this.streams.delete(device.eventPath);
      this.log.debug('Stopped reading %s for %s.', device.eventPath, device.name);
    });

    this.log.info('Listening for Linux input events from %s (%s).', device.name, device.id);
  }

  private handleEventData(device: InputDevice, state: EventStreamState, chunk: Buffer): void {
    const data = Buffer.concat([state.remainder, chunk]);
    let offset = 0;

    while (offset + this.eventSize <= data.length) {
      const event = data.subarray(offset, offset + this.eventSize);
      const type = event.readUInt16LE(this.eventTypeOffset);
      const code = event.readUInt16LE(this.eventTypeOffset + 2);
      const value = event.readInt32LE(this.eventTypeOffset + 4);

      if (type === EV_KEY && value === KEY_PRESS && this.triggerKeyCodes.has(code)) {
        this.onButtonPress(device.id, code);
      }

      offset += this.eventSize;
    }

    state.remainder = data.subarray(offset);
  }
}

function readInputDevices(deviceNamePrefix: string): InputDevice[] {
  const content = readFileSync(INPUT_DEVICES_PATH, 'utf8');
  const blocks = content.split(/\n\s*\n/);
  const devices: InputDevice[] = [];

  for (const block of blocks) {
    const name = block.match(/N:\s+Name="([^"]+)"/)?.[1];
    if (!name?.startsWith(deviceNamePrefix)) {
      continue;
    }

    const eventName = block.match(/H:\s+Handlers=.*\b(event\d+)\b/)?.[1];
    const uniqueId = block.match(/U:\s+Uniq=([^\n]+)/)?.[1]?.trim();
    if (!eventName || !uniqueId) {
      continue;
    }

    devices.push({
      id: normalizeBluetoothId(uniqueId),
      name,
      eventPath: `${EVENT_DEVICE_DIR}/${eventName}`,
    });
  }

  return devices;
}

function formatError(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  return String(error);
}
