import { test } from 'node:test';
import assert from 'node:assert/strict';
import { leaveAction } from './challenges.js';

const me = 'me-id';

test('member leaving just leaves', () => {
  const a = leaveAction({ isOwner: false, members: [{ id: me, status: 'accepted' }] }, me);
  assert.equal(a.kind, 'leave');
  assert.equal(a.label, 'Leave');
});

test('owner with another member who joined hands the challenge over', () => {
  const a = leaveAction({
    isOwner: true,
    members: [{ id: me, status: 'accepted' }, { id: 'b', status: 'accepted' }],
  }, me);
  assert.equal(a.kind, 'handover');
  assert.equal(a.label, 'Leave');
  assert.match(a.done, /continues/);
});

test('owner alone (only pending invites) deletes the challenge', () => {
  const a = leaveAction({
    isOwner: true,
    members: [{ id: me, status: 'accepted' }, { id: 'b', status: 'invited' }],
  }, me);
  assert.equal(a.kind, 'delete');
  assert.equal(a.label, 'Delete');
});

test('missing data never throws', () => {
  assert.equal(leaveAction(null).kind, 'leave');
  assert.equal(leaveAction({ isOwner: true }).kind, 'delete');
});
