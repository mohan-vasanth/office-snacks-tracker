import { test } from 'node:test';
import assert from 'node:assert/strict';
import { urlBase64ToUint8Array, isStaleSubscriptionOwner } from '../src/push.js';

test('urlBase64ToUint8Array decodes a base64url VAPID key into the expected bytes', () => {
  // "hello" base64url-encoded (no padding), as a VAPID key generator would print it.
  const bytes = urlBase64ToUint8Array('aGVsbG8');
  assert.equal(Buffer.from(bytes).toString('utf8'), 'hello');
});

test('urlBase64ToUint8Array handles the URL-safe "-" and "_" characters', () => {
  // Bytes [0xfb, 0xff] encode to "-_8" in base64url vs "+/8=" in standard base64.
  const bytes = urlBase64ToUint8Array('-_8');
  assert.deepEqual([...bytes], [0xfb, 0xff]);
});

test('urlBase64ToUint8Array pads correctly for every remainder length', () => {
  assert.equal(urlBase64ToUint8Array('aGVsbG8').length, 5); // remainder 3 -> 1 pad char
  assert.equal(urlBase64ToUint8Array('aGk').length, 2); // "hi", remainder 3 -> 1 pad char
  assert.equal(urlBase64ToUint8Array('aGVsbG9v').length, 6); // "helloo", remainder 0 -> no pad
});

test('urlBase64ToUint8Array round-trips a realistic 65-byte VAPID public key length', () => {
  const raw = Buffer.from(Array.from({ length: 65 }, (_, i) => i));
  const base64url = raw.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const bytes = urlBase64ToUint8Array(base64url);
  assert.deepEqual([...bytes], [...raw]);
});

test('isStaleSubscriptionOwner is false when no owner has been stored yet (first subscribe on this device)', () => {
  assert.equal(isStaleSubscriptionOwner(null, 42), false);
  assert.equal(isStaleSubscriptionOwner(undefined, 42), false);
});

test('isStaleSubscriptionOwner is false when the stored owner matches, even across string/number types', () => {
  assert.equal(isStaleSubscriptionOwner('42', 42), false);
  assert.equal(isStaleSubscriptionOwner(42, '42'), false);
  assert.equal(isStaleSubscriptionOwner('7', '7'), false);
});

test('isStaleSubscriptionOwner is true when the device subscription belongs to a different employee', () => {
  assert.equal(isStaleSubscriptionOwner('42', 7), true);
  assert.equal(isStaleSubscriptionOwner(7, 42), true);
});
