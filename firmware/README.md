# BU840XE firmware

The Fanstel BU840XE is an nRF52840 with a Skyworks SKY66112-11 front end
(PA about +20 dBm out, LNA) and a u.FL antenna. It ships with no
Bluetooth controller firmware, so it is flashed once with this image before
it goes into a gateway. After that it is an ordinary USB
Bluetooth adapter: btusb binds it by class, there is no firmware file on the
gateway, and pulzr-edge-ble drives it like any other.

| | |
|---|---|
| Image | MCUboot, then this directory: Zephyr's `hci_usb` sample plus an mcumgr port (`prj.conf`, `bu840xe.conf`, `bu840xe.overlay`), board `nrf52840dongle/nrf52840/bare`, version from `VERSION` |
| Updates | mcumgr over its CDC ACM port, into slot 1; MCUboot test-boots it and the image confirms itself once USB is up, so one that never gets there rolls back. Unsigned for now: MCUboot checks only the SHA-256 |
| USB | `2fe3:000b`, product "BU840XE Long Range", serial = the chip's device ID; a Bluetooth HCI function (class `e0`) and a CDC ACM port for updates |
| PHYs | 1M, 2M, Coded (S=8); extended scanning |
| Links | 4 at once, DLE 251 |
| Front end | CTX P0.17 / CRX P0.19 driven by the controller, CPS P0.06 low, CHL P0.08 high |
| TX power | radio 0 dBm (the module's FCC grant allows up to +2) |

A PulzrOS gateway with both prefers the dongle over the board's own chip
(PulzrOS `edge_ble_controller`), and a dongle plugged in later takes over
from the chip (`hotplug.d/bluetooth/40-pulzr-probe`).

## LEDs

Two RGB LEDs, each color lit by a low pin: bottom red P0.11, green P0.13,
blue P0.12; top red P0.28, green P0.26, blue P0.27. Fanstel publishes no
BU840XE schematic; the pins were found on the bench. The overlay drops the
nRF52840 Dongle's LED nodes, two of whose pins (P0.06, P0.08) are the front
end's here.

The bottom LED is the dongle's state, the top one its traffic:

| LED | Pattern | Means |
|---|---|---|
| Bottom | Green steady | Ready |
| Bottom | Blue flash every 2 s | No host has configured USB, or it suspended the port |
| Bottom | Red and blue taking turns | An image is uploading, or uploaded and waiting for the reset |
| Bottom | Red blinking fast | USB or the Bluetooth controller did not start (the image stays unconfirmed) |
| Top | Blue flash | HCI events or data to the host, at most 4 a second |
| Both | Dark, for about 20 s after an update | MCUboot swapping the image in |

## Build

```sh
./build.sh          # MCUboot and the controller, under build/
```

Needs a west workspace at the Zephyr revision `../west.yml` pins (s7-counter's)
with its SDK (`ZEPHYR_WORKSPACE`, default `~/zephyrproject`). The image's
version is `VERSION`'s. CI builds every push the same way, and a `v*` tag
matching `VERSION` publishes `zephyr.signed.bin`, `mcuboot.hex` and
`zephyr.signed.hex` as a release.

## First flash, over SWD

Fanstel's page says the dongles come with a Nordic secure USB bootloader.
The one flashed so far (2026-12-14) had none: Nordic's MBR, an S140
SoftDevice and the nRF5 SDK `usbd_ble_uart` example (USB `1915:521a`, serial
`000000000000`), which answers nothing on its port, and no bootloader address
in UICR. No button or reset reaches a DFU mode, so MCUboot goes on once over
SWD (the board's TC2050 pads) with a Black Magic Probe, from a mass erase:

```sh
arm-none-eabi-gdb -nx --batch -ex "target extended-remote /dev/cu.usbmodem<gdb port>" \
  -ex "monitor swdp_scan" -ex "attach 1" \
  -ex "dump binary memory factory-flash.bin 0x0 0x100000" \
  -ex "dump binary memory factory-uicr.bin 0x10001000 0x10001400" \
  -ex "monitor erase_mass" \
  -ex "load mcuboot.hex" \
  -ex "load zephyr.signed.hex" \
  -ex "monitor reset" -ex "detach"
```

Keep the factory dump: Fanstel's image is theirs, so not here. The probe
can leave the core halted after `detach`; attaching once more and
`continue &` lets it run. An ST-Link with ST's own firmware cannot do this:
OpenOCD's high-level adapter fails to attach to the nRF52.

## Updates, over USB

From then on, over the dongle's CDC ACM port. On a PulzrOS gateway Pulzr
does it (Update Firmware, in the README one level up); by hand, with any
mcumgr client, for example `nrfutil mcu-manager serial`:

```sh
nrfutil mcu-manager serial image-upload --serial-port <port> --firmware zephyr.signed.bin
nrfutil mcu-manager serial image-test   --serial-port <port> --hash <its hash: nrfutil mcu-manager image-hash>
nrfutil mcu-manager serial reset        --serial-port <port>
```

Checked on the bench (2026-12-14): 0.0.0 to 0.0.2 uploaded in 6 s, swapped in
about 20 s, back confirmed; an image that never confirms itself (plain
`hci_usb`, 0.0.9) ran once and was rolled back to 0.0.2 at the next reset.
