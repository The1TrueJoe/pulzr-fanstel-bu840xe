# SPDX-License-Identifier: Apache-2.0
# The BU840XE's controller: Zephyr's hci_usb sample, plus an mcumgr port so
# the gateway updates it over USB, under MCUboot.
cmake_minimum_required(VERSION 3.20.0)
set(EXTRA_CONF_FILE ${CMAKE_CURRENT_LIST_DIR}/bu840xe.conf)
set(DTC_OVERLAY_FILE ${CMAKE_CURRENT_LIST_DIR}/bu840xe.overlay)
find_package(Zephyr REQUIRED HINTS $ENV{ZEPHYR_BASE})
project(bu840xe)

include(${ZEPHYR_BASE}/samples/subsys/usb/common/common.cmake)
target_sources(app PRIVATE src/main.c)
# main.c's LEDs watch the controller's start and HCI traffic to the host.
zephyr_ld_options(-Wl,--wrap=bt_enable_raw -Wl,--wrap=usbd_ep_enqueue)
