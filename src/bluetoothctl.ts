import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';

import type { Logging } from 'homebridge';

export interface BluetoothDevice {
  id: string;
  name: string;
}

export class Bluetoothctl {
  private process?: ChildProcessWithoutNullStreams;
  private readonly knownNames = new Map<string, string>();
  private readonly lastPairAttempts = new Map<string, number>();
  private readonly pairingQueue: BluetoothDevice[] = [];
  private isPairing = false;

  constructor(
    private readonly log: Logging,
    private readonly deviceNamePrefix: string,
    private readonly onDevice: (device: BluetoothDevice) => void,
  ) {
  }

  public start(): void {
    if (process.platform !== 'linux') {
      this.log.warn('Bluetooth pairing is only supported on Linux/BlueZ. This host is %s.', process.platform);
      return;
    }

    if (this.process) {
      return;
    }

    this.process = spawn('bluetoothctl', [], { stdio: 'pipe' });
    this.process.stdout.setEncoding('utf8');
    this.process.stderr.setEncoding('utf8');

    this.process.stdout.on('data', (data: string) => this.handleOutput(data));
    this.process.stderr.on('data', (data: string) => {
      const message = data.trim();
      if (message) {
        this.log.debug('bluetoothctl stderr: %s', message);
      }
    });

    this.process.on('error', (error) => {
      this.log.warn('Unable to start bluetoothctl: %s', error.message);
      this.process = undefined;
    });

    this.process.on('exit', (code, signal) => {
      this.log.warn('bluetoothctl exited with code %s signal %s.', code, signal);
      this.process = undefined;
    });

    this.send('agent NoInputNoOutput');
    this.send('default-agent');
    this.send('power on');
    this.send('scan on');
  }

  public stop(): void {
    if (!this.process) {
      return;
    }

    this.send('scan off');
    this.send('quit');
    this.process.kill();
    this.process = undefined;
  }

  public queuePairAndConnect(device: BluetoothDevice): void {
    if (this.pairingQueue.some((queued) => queued.id === device.id)) {
      return;
    }

    const now = Date.now();
    const lastAttempt = this.lastPairAttempts.get(device.id) ?? 0;
    if (now - lastAttempt < 5 * 60 * 1000) {
      return;
    }

    this.lastPairAttempts.set(device.id, now);
    this.pairingQueue.push(device);
    void this.drainPairingQueue();
  }

  private async drainPairingQueue(): Promise<void> {
    if (this.isPairing) {
      return;
    }

    this.isPairing = true;

    try {
      let device = this.pairingQueue.shift();
      while (device) {
        this.log.info('Pairing/trusting/connecting %s (%s).', device.name, device.id);
        this.send(`pair ${device.id}`);
        await delay(5000);
        this.send(`trust ${device.id}`);
        await delay(1000);
        this.send(`connect ${device.id}`);
        await delay(3000);
        device = this.pairingQueue.shift();
      }
    } finally {
      this.isPairing = false;
    }
  }

  private handleOutput(data: string): void {
    for (const rawLine of data.split(/\r?\n/)) {
      const line = stripAnsi(rawLine).trim();
      if (!line) {
        continue;
      }

      this.log.debug('bluetoothctl: %s', line);
      this.parseDeviceLine(line);
    }
  }

  private parseDeviceLine(line: string): void {
    const nameChange = line.match(/Device\s+([0-9A-Fa-f:]{17})\s+Name:\s+(.+)$/);
    if (nameChange) {
      this.rememberDevice(nameChange[1], nameChange[2]);
      return;
    }

    const advertised = line.match(/Device\s+([0-9A-Fa-f:]{17})\s+(.+)$/);
    if (advertised) {
      this.rememberDevice(advertised[1], advertised[2]);
    }
  }

  private rememberDevice(rawId: string, name: string): void {
    const id = normalizeBluetoothId(rawId);
    this.knownNames.set(id, name);

    if (!name.startsWith(this.deviceNamePrefix)) {
      return;
    }

    this.onDevice({ id, name });
  }

  private send(command: string): void {
    if (!this.process || this.process.killed) {
      return;
    }

    this.log.debug('bluetoothctl < %s', command);
    this.process.stdin.write(`${command}\n`);
  }
}

export function normalizeBluetoothId(id: string): string {
  const hex = id.trim().toUpperCase().replace(/[^0-9A-F]/g, '');
  if (hex.length === 12) {
    return hex.match(/.{1,2}/g)?.join(':') ?? id.trim().toUpperCase();
  }

  return id.trim().toUpperCase();
}

function stripAnsi(value: string): string {
  return value.replace(/\u001B\[[0-?]*[ -/]*[@-~]/g, '');
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
