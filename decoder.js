// Fanstel BU840XE USB Bluetooth dongle, a gateway accessory: the gateway's
// long-range Bluetooth radio, part of the gateway it is plugged into, driven
// by Pulzr through it (Pulzr docs, "Gateway accessories").
//
// Flashed with this repository's firmware (firmware/), it is two things on
// USB: a Bluetooth controller the gateway's own Bluetooth stack uses, and an
// mcumgr (SMP) port for its updates, under MCUboot. This codec speaks only to
// the second, through gateway requests that name no port: the gateway finds
// it by the accessory's USB id.
//
//   usb.smp.images   its image list: slot, version, hash, active, confirmed,
//                    pending. `wait_s` waits that long for it to come back
//                    after a reset.
//   usb.smp.reset    restarts it (restart: for one that is up but stuck).
//   usb.smp.upload   fetches the image at `url` (checked against `size` and
//                    `sha256` before the dongle is touched), uploads it to
//                    slot 1, marks it for a test boot and resets the dongle.
//
// MCUboot runs a new image once; the image confirms itself on the first SMP
// request it hears with USB and its controller up (the read after the reset),
// and one that hears none in 2 minutes resets and is rolled back.
// firmware.update reads the list again once the dongle is back: slot 0 the
// new image, confirmed, is done; the old one there is a rollback.

// The swap of a ~170 KB image took about 10 s on the bench, then USB came back.
var BACK_S = 60;
// Image list reads after the upload, at most: one can come before the reset.
var READS = 4;

function failed(error, reason) {
  return {data: {status: 'failed', error: error, reason: reason || 'error'}};
}

function ask(intent) {
  return {data: {status: 'pending', intents: [intent]}};
}

function slot(images, n) {
  for (var i = 0; i < (images || []).length; i++) {
    var x = images[i];
    if (x.slot === n && (x.image === undefined || x.image === 0)) return x;
  }
  return null;
}

// What its gateway's Backhaul shows (device.json facts).
function state(images) {
  var s0 = slot(images, 0), s1 = slot(images, 1);
  return {firmware: s0 ? s0.version : null, confirmed: s0 ? !!s0.confirmed : null,
          waiting: s1 && s1.pending ? s1.version : null, updates: true};
}

// A request the gateway could not make: not plugged in, or a PulzrOS that has
// no USB SMP yet.
function unanswered(r) {
  if (/^(refused )?unknown/.test(r.error || '')) {
    return failed("this gateway's PulzrOS cannot reach a USB serial port's SMP yet: update it", 'unknown');
  }
  return null;
}

function status(ip) {
  var r = ip.results || [];
  if (!r.length) return ask({op: 'usb.smp.images', label: 'images'});
  if (!r[0].ok) {
    var why = unanswered(r[0]);
    if (why) return why;
    // Fanstel's own firmware, or anything else on its USB id, answers no SMP:
    // this firmware goes on once over SWD (README).
    var none = {firmware: null, confirmed: null, waiting: null, updates: false};
    return {data: {status: 'done', state: none,
                   data: {updates: false, error: r[0].error || null,
                          note: 'It answers no updates over USB: flash it once over SWD.'}}};
  }
  var now = state(r[0].images);
  return {data: {status: 'done', data: {images: r[0].images, state: now}, state: now}};
}

function update(ip) {
  var p = ip.params, r = ip.results || [];
  if (!/^https:\/\//.test(p.url || '')) return failed('url is an https link to zephyr.signed.bin', 'invalid');
  if (!/^[0-9a-f]{64}$/.test(p.sha256 || '')) return failed('sha256 is 64 lower-case hex digits', 'invalid');
  if (!(p.size > 0)) return failed('size is the image\'s length in bytes', 'invalid');
  if (!r.length) {
    return ask({op: 'usb.smp.upload', url: p.url, sha256: p.sha256, size: p.size, label: 'upload'});
  }
  var up = r[0];
  if (!up.ok) return unanswered(up) || failed('upload: ' + (up.error || 'failed'), 'undeliverable');
  var was = slot(up.before, 0);
  if (up.already) {
    var same = state(up.before);
    return {data: {status: 'done', state: same,
                   data: {already: true, version: same.firmware, confirmed: same.confirmed}}};
  }
  if (!up.slot1 || !up.slot1.hash) return failed('the gateway gave no slot 1 hash after the upload');
  // Back from the reset, and checked: wait for it, then read its list.
  var reads = r.slice(1), last = reads[reads.length - 1];
  if (!last) return ask({op: 'usb.smp.images', wait_s: BACK_S, label: 'after reset'});
  if (!last.ok) {
    return unanswered(last) || failed('it did not come back after the reset: ' + (last.error || ''), 'error');
  }
  var s0 = slot(last.images, 0), s1 = slot(last.images, 1), now = state(last.images);
  var mine = s0 && s0.hash === up.slot1.hash;
  // The new image still pending in slot 1: the read reached the old image
  // before its reset took. Read again; the port is gone a while, then back.
  if (!mine && s1 && s1.hash === up.slot1.hash && s1.pending && reads.length < READS) {
    return ask({op: 'usb.smp.images', wait_s: BACK_S, label: 'after reset'});
  }
  if (!mine) {
    return {data: {status: 'failed', reason: 'error', state: now,
                   error: 'it rolled back to ' + (s0 ? s0.version : 'nothing') + ': the new image never confirmed itself'}};
  }
  // Running the new image, not yet confirmed: it confirms itself once its
  // USB is up, so a moment later it has.
  if (!s0.confirmed) {
    if (reads.length < READS) return ask({op: 'usb.smp.images', wait_s: BACK_S, label: 'confirmed?'});
    return {data: {status: 'failed', reason: 'error', state: now,
                   error: 'the new image runs but has not confirmed itself: the next reset rolls it back'}};
  }
  return {data: {status: 'done', state: now,
                 data: {version: now.firmware, was: was ? was.version : null, confirmed: true,
                        bytes: up.bytes, seconds: up.seconds}}};
}

function restart(ip) {
  var r = ip.results || [];
  if (!r.length) return ask({op: 'usb.smp.reset', label: 'reset'});
  if (!r[0].ok) return unanswered(r[0]) || failed('reset: ' + (r[0].error || 'failed'), 'undeliverable');
  if (r.length < 2) return ask({op: 'usb.smp.images', wait_s: BACK_S, label: 'after reset'});
  if (!r[1].ok) {
    return unanswered(r[1]) || failed('it did not come back after the reset: ' + (r[1].error || ''), 'error');
  }
  var now = state(r[1].images);
  return {data: {status: 'done', state: now, data: {version: now.firmware, confirmed: now.confirmed}}};
}

var COMMANDS = {'status': status, 'restart': restart, 'firmware.update': update};

function encodeDownlink(input) {
  var ip = input.ip, fn = COMMANDS[ip.command];
  if (!fn) return failed('no command ' + ip.command, 'unknown');
  ip.params = ip.params || {};
  return fn(ip);
}

function decodeUplink(input) {
  return {data: {}};
}

if (typeof module !== 'undefined') module.exports = {encodeDownlink: encodeDownlink, decodeUplink: decodeUplink};
