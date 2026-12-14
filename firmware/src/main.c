/*
 * The BU840XE's controller: hci_usb's main, then the image confirms itself,
 * so MCUboot keeps it. An image that never brings USB up is not confirmed
 * and rolls back at the next reset.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

#include <zephyr/kernel.h>
#include <zephyr/usb/usbd.h>
#include <zephyr/dfu/mcuboot.h>

#include <sample_usbd.h>

int main(void)
{
	struct usbd_context *usbd = sample_usbd_init_device(NULL);

	if (usbd == NULL || usbd_enable(usbd) != 0) {
		return -ENODEV;
	}
	if (!boot_is_img_confirmed()) {
		boot_write_img_confirmed();
	}
	return 0;
}
