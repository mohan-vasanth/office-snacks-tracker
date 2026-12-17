import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bellClickAction, NOTIFICATION_BLOCKED_MESSAGE, shouldAutoRecoverSubscription } from '../src/notificationPermission.js';

test('bellClickAction: granted permission just (re)subscribes, no prompt', () => {
  assert.equal(bellClickAction('granted'), 'subscribe');
});

test('bellClickAction: default permission requests once (this click is the user gesture) then subscribes', () => {
  assert.equal(bellClickAction('default'), 'request-then-subscribe');
});

test('bellClickAction: denied permission only explains -- requestPermission is never called again', () => {
  assert.equal(bellClickAction('denied'), 'explain-denied');
});

test('bellClickAction: unsupported/unknown permission values are a no-op', () => {
  assert.equal(bellClickAction('unsupported'), 'noop');
  assert.equal(bellClickAction(undefined), 'noop');
});

test('NOTIFICATION_BLOCKED_MESSAGE explains blocked notifications and how to re-enable them', () => {
  assert.match(NOTIFICATION_BLOCKED_MESSAGE, /blocked/i);
  assert.match(NOTIFICATION_BLOCKED_MESSAGE, /site settings/i);
});

test('shouldAutoRecoverSubscription: only recovers when permission is already granted and the account has an employee id', () => {
  assert.equal(shouldAutoRecoverSubscription('granted', 5), true);
  assert.equal(shouldAutoRecoverSubscription('default', 5), false);
  assert.equal(shouldAutoRecoverSubscription('denied', 5), false);
  assert.equal(shouldAutoRecoverSubscription('granted', null), false);
  assert.equal(shouldAutoRecoverSubscription('granted', undefined), false);
});

test('shouldAutoRecoverSubscription never auto-subscribes an admin account (no employeeId)', () => {
  assert.equal(shouldAutoRecoverSubscription('granted', null), false);
});
