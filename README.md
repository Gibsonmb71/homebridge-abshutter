# Homebridge AB Shutter

Homebridge dynamic platform plugin for Bluetooth `AB Shutter3` camera shutter buttons. Each paired shutter button becomes a HomeKit stateless programmable switch, so a button click can trigger a HomeKit automation.

## What it does

- Scans nearby Bluetooth devices with BlueZ/`bluetoothctl` and only accepts advertised names that start with `AB Shutter3`.
- Pairs, trusts, and connects matching remotes.
- Creates one HomeKit button per discovered Bluetooth device.
- Persists each accessory using the Bluetooth address, so the same physical button maps back to the same HomeKit accessory after Homebridge restarts.
- Supports multiple shutter buttons at the same time.
- Watches Linux HID input events and emits a HomeKit `SINGLE_PRESS` event when the remote sends `KEY_VOLUMEUP`.

## Install

```sh
npm install -g homebridge-abshutter
```

This plugin is intended for Linux hosts such as Raspberry Pi OS. It uses:

- `bluetoothctl` from BlueZ for scanning, pairing, trusting, and connecting.
- `/proc/bus/input/devices` and `/dev/input/event*` for HID key events.

Make sure Homebridge can run `bluetoothctl` and read input events. On Raspberry Pi OS, adding the Homebridge user to the `bluetooth` and `input` groups is usually the cleanest setup:

```sh
sudo usermod -aG bluetooth,input homebridge
```

Restart Homebridge after changing groups.

## Homebridge config

The minimal config is:

```json
{
  "platform": "ABShutter",
  "name": "AB Shutter"
}
```

Optional config:

```json
{
  "platform": "ABShutter",
  "name": "AB Shutter",
  "deviceNamePrefix": "AB Shutter3",
  "autoDiscover": true,
  "scanIntervalSeconds": 30,
  "buttonDebounceMs": 750,
  "triggerKeyCodes": [115],
  "ignoredDeviceIds": [],
  "devices": [
    {
      "id": "A1:B2:C3:D4:E5:F6",
      "name": "Kitchen Shutter"
    }
  ]
}
```

`devices` is useful once you know a button's Bluetooth id from the Homebridge logs and want a fixed friendly name. `ignoredDeviceIds` prevents a discovered button from being added.

`triggerKeyCodes` defaults to `[115]`, which is Linux `KEY_VOLUMEUP`. If you also want the Android/Enter button on a two-button remote, add key code `28`.

## Pairing behavior

Turn on an `AB Shutter3` button near the Raspberry Pi. When Homebridge sees it advertise, the plugin runs `pair`, `trust`, and `connect` through `bluetoothctl`, then watches the Linux input device BlueZ creates for the remote. Pressing the shutter button sends a volume-up keyboard event; the plugin turns that event into a HomeKit single-press event.

Bluetooth identity is controlled by the remote itself. If a button advertises the same Bluetooth address after being unpaired and paired again, it will keep the same HomeKit accessory. If a particular remote changes its Bluetooth identity, Homebridge cannot prove it is the same physical button, so it will appear as a new device.

## Development

```sh
npm install
npm run build
npm run watch
```

The watch script runs Homebridge with `test/hbConfig/config.json`.
