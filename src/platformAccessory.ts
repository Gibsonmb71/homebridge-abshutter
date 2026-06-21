import type { PlatformAccessory, Service } from 'homebridge';

import type { ShutterDeviceContext } from './config';
import type { ABShutterPlatform } from './platform';

export class ABShutterPlatformAccessory {
  private readonly service: Service;

  constructor(
    private readonly platform: ABShutterPlatform,
    private readonly accessory: PlatformAccessory<ShutterDeviceContext>,
  ) {
    const { Characteristic, Service } = this.platform;
    const context = this.accessory.context;

    this.accessory
      .getService(Service.AccessoryInformation)
      ?.setCharacteristic(Characteristic.Manufacturer, 'AB Shutter')
      .setCharacteristic(Characteristic.Model, 'AB Shutter3')
      .setCharacteristic(Characteristic.SerialNumber, context.deviceId);

    this.service = this.accessory.getService(Service.StatelessProgrammableSwitch)
      ?? this.accessory.addService(Service.StatelessProgrammableSwitch, context.displayName);

    this.service
      .setCharacteristic(Characteristic.Name, context.displayName)
      .setCharacteristic(Characteristic.ServiceLabelIndex, 1);
  }

  public updateName(displayName: string): void {
    this.accessory.context.displayName = displayName;
    this.service.updateCharacteristic(this.platform.Characteristic.Name, displayName);
  }

  public triggerSinglePress(): void {
    this.platform.log.debug('Triggering HomeKit single press for %s', this.accessory.context.displayName);
    this.service.updateCharacteristic(
      this.platform.Characteristic.ProgrammableSwitchEvent,
      this.platform.Characteristic.ProgrammableSwitchEvent.SINGLE_PRESS,
    );
  }
}
