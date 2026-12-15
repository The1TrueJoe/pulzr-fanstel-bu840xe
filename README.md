# pulzr-fanstel-bu840xe

A [Pulzr](https://pulzr.net) gateway accessory type for the Fanstel BU840XE
USB Bluetooth dongle: an nRF52840 with a Skyworks front end (about +20 dBm
out, an LNA) and a u.FL antenna, for Bluetooth at a car park's distances.
Since 0.0.5 the firmware holds the front end in bypass: with the controller
switching it, every GATT connection dropped within seconds. Until that is
fixed it has the nRF52840's own +8 dBm and sensitivity.
Plugged into a PulzrOS gateway, it is the gateway's Bluetooth radio, not a
device: offered on the gateway's **Backhaul** page by its USB id, attached
there, and updated from Pulzr.

It ships with no Bluetooth controller firmware. This repository's
(`firmware/`) goes on once over SWD: MCUboot, then Zephyr's `hci_usb` with an
mcumgr port beside it. After that the gateway's own Bluetooth stack uses it
like any other USB adapter, and its updates go over USB.

| USB | What it is |
|---|---|
| `2fe3:000b` "BU840XE Long Range" | This firmware: a Bluetooth controller (class `e0`) and a CDC ACM port carrying mcumgr (SMP) |
| `1915:521a` | Fanstel's own firmware (the nRF5 SDK's `usbd_ble_uart` example): it answers no updates, so Status says to flash it once over SWD |

Its codec (`decoder.js`) runs in Pulzr and turns each command into requests
its gateway makes for it (Pulzr docs, "Gateway accessories"): `usb.smp.images`
and `usb.smp.upload`, which name no port. The gateway finds the dongle's port
by the accessory's USB id.

## Commands

| Command | What |
|---|---|
| `status` | Its image list: the running version, whether it is confirmed, what waits in slot 1. Its `state`, shown on the gateway's Backhaul. Run when it is attached |
| `firmware.update` | `url`, `sha256` and `size` of a `zephyr.signed.bin` (a release's notes give all three). Pulzr fetches it from a host `device.json` lists (`cloud.hosts`: GitHub's) and checks its length and SHA-256 before anything reaches the gateway, which gets a one-time link to it, uploads it to slot 1, marks it for a test boot and resets the dongle. MCUboot runs it once and the image confirms itself once its USB is up; the command then reads the list again: the new image in slot 0, confirmed, is done, the old one is a rollback. The gateway's Bluetooth is gone for about 15 s, so it is a person's, in the console |

The gateway fetches only from its firmware hosts (PulzrOS
`pulzr.edge.firmware_hosts`).

## Firmware

`firmware/`, with its own [README](firmware/README.md): building, the first
flash over SWD, and updates by hand. CI builds it on every push, on the
Zephyr revision `west.yml` pins; a `v*` tag matching `firmware/VERSION`
publishes `zephyr.signed.bin` (the update over USB), `mcuboot.hex` and
`zephyr.signed.hex` (the first flash) as a release. Images are not signed
yet: MCUboot checks only their SHA-256.

## Tests

`tests.json` holds Pulzr's test vectors: status, Fanstel's own firmware,
updates that confirm, roll back or were already done, each with the
gateway's answers in the order the codec asks for them.
[pulzr-codec](https://github.com/pulzar-net/pulzr-codec) runs them in the
runtime Pulzr runs the codec in, here with `pulzr-codec test .` and on every
push in GitHub Actions; Pulzr deploys a push when its run passes.

## License

MIT
