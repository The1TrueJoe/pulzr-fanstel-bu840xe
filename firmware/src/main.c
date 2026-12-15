/*
 * The BU840XE's controller: hci_usb's main, then the image confirms itself,
 * so MCUboot keeps it. An image whose USB or controller does not start is
 * not confirmed and rolls back at the next reset.
 *
 * Then main drives the two LEDs, most important first:
 *   fault    red blinks 4 times a second, blue off: USB or the controller
 *            did not start
 *   update   red and blue take turns, 4 times a second: an image is being
 *            uploaded, or is uploaded and waiting for the reset
 *   waiting  blue flashes once every 2 s: no host has configured USB, or
 *            it suspended the port
 *   ready    blue steady, blinking off briefly as HCI events and data go
 *            to the host, at most 4 blinks a second
 * Both are dark while MCUboot swaps an image in.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

#include <string.h>
#include <zephyr/kernel.h>
#include <zephyr/drivers/gpio.h>
#include <zephyr/drivers/usb/udc.h>
#include <zephyr/usb/usbd.h>
#include <zephyr/dfu/mcuboot.h>
#include <zephyr/mgmt/mcumgr/mgmt/callbacks.h>
#include <zephyr/mgmt/mcumgr/grp/img_mgmt/img_mgmt_callbacks.h>

#include <sample_usbd.h>

#define TICK_MS 25

static const struct gpio_dt_spec red = GPIO_DT_SPEC_GET(DT_ALIAS(led_red), gpios);
static const struct gpio_dt_spec blue = GPIO_DT_SPEC_GET(DT_ALIAS(led_blue), gpios);

/* bt_hci_preinit's bt_enable_raw, run before main; -EAGAIN if it never ran. */
static int bt_rc = -EAGAIN;
static atomic_t hci_in;
static atomic_t configured, suspended;
/* 0: none; -1: uploading; else the uptime (s) the finished upload's pattern ends. */
static atomic_t update_until;

int __real_bt_enable_raw(struct k_fifo *rx_queue);
int __wrap_bt_enable_raw(struct k_fifo *rx_queue)
{
	bt_rc = __real_bt_enable_raw(rx_queue);
	return bt_rc;
}

int __real_usbd_ep_enqueue(const struct usbd_class_data *c_data, struct net_buf *buf);
int __wrap_usbd_ep_enqueue(const struct usbd_class_data *c_data, struct net_buf *buf)
{
	if (USB_EP_DIR_IS_IN(udc_get_buf_info(buf)->ep) && strcmp(c_data->name, "bt_hci_0") == 0) {
		atomic_inc(&hci_in);
	}
	return __real_usbd_ep_enqueue(c_data, buf);
}

static void usb_msg(struct usbd_context *const ctx, const struct usbd_msg *msg)
{
	switch (msg->type) {
	case USBD_MSG_CONFIGURATION:
		atomic_set(&configured, msg->status != 0);
		break;
	case USBD_MSG_RESET:
	case USBD_MSG_VBUS_REMOVED:
		atomic_set(&configured, 0);
		atomic_set(&suspended, 0);
		break;
	case USBD_MSG_SUSPEND:
		atomic_set(&suspended, 1);
		break;
	case USBD_MSG_RESUME:
		atomic_set(&suspended, 0);
		break;
	default:
		break;
	}
}

static enum mgmt_cb_return dfu_event(uint32_t event, enum mgmt_cb_return prev_status,
				     int32_t *rc, uint16_t *group, bool *abort_more, void *data,
				     size_t data_size)
{
	switch (event) {
	case MGMT_EVT_OP_IMG_MGMT_DFU_STARTED:
		atomic_set(&update_until, -1);
		break;
	case MGMT_EVT_OP_IMG_MGMT_DFU_PENDING:
		/* The gateway marks it for test and resets next; if it never does,
		 * the pattern ends on its own.
		 */
		atomic_set(&update_until, (atomic_val_t)(k_uptime_get() / 1000 + 60));
		break;
	default: /* STOPPED: the upload failed or was reset. */
		atomic_set(&update_until, 0);
		break;
	}
	return MGMT_CB_OK;
}

static struct mgmt_callback dfu_cb = {
	.callback = dfu_event,
	.event_id = MGMT_EVT_OP_IMG_MGMT_DFU_STARTED | MGMT_EVT_OP_IMG_MGMT_DFU_STOPPED |
		    MGMT_EVT_OP_IMG_MGMT_DFU_PENDING,
};

static void show(bool r, bool b)
{
	gpio_pin_set_dt(&red, r);
	gpio_pin_set_dt(&blue, b);
}

static bool updating(int64_t now)
{
	atomic_val_t u = atomic_get(&update_until);

	return u == -1 || (u != 0 && now / 1000 < u);
}

int main(void)
{
	bool fault = bt_rc != 0;
	struct usbd_context *usbd;
	atomic_val_t seen = 0;
	int64_t blink_at = -1000;

	gpio_pin_configure_dt(&red, GPIO_OUTPUT_INACTIVE);
	gpio_pin_configure_dt(&blue, GPIO_OUTPUT_INACTIVE);
	mgmt_callback_register(&dfu_cb);

	usbd = sample_usbd_init_device(usb_msg);
	if (usbd == NULL || usbd_enable(usbd) != 0) {
		fault = true;
	}
	/* A new image whose USB or controller fails stays unconfirmed: the next
	 * reset rolls it back.
	 */
	if (!fault && !boot_is_img_confirmed()) {
		boot_write_img_confirmed();
	}

	for (;;) {
		int64_t now = k_uptime_get();
		atomic_val_t n = atomic_get(&hci_in);

		if (fault) {
			show((now / 125) % 2 == 0, false);
		} else if (updating(now)) {
			bool r = (now / 250) % 2 == 0;

			show(r, !r);
		} else if (!atomic_get(&configured) || atomic_get(&suspended)) {
			show(false, now % 2000 < 100);
		} else {
			/* Off for 50 ms, then on for at least 200 ms. */
			if (n != seen && now - blink_at >= 250) {
				seen = n;
				blink_at = now;
			}
			show(false, now - blink_at >= 50);
		}
		k_msleep(TICK_MS);
	}
	return 0;
}
