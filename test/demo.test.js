import test from 'node:test';
import assert from 'node:assert/strict';
import { touch, arrive, fresh, Later } from '../demo/rev.js';

test('調声: 直した後の音ができるまで、古い音は使わず、できたら1度だけ保存する', () => {
  const s = {}, t = {}, later = new Later(), saved = [], job = () => saved.push([s.b, t.b]);
  arrive(s, touch(s), 's1'); arrive(t, touch(t), 't1');
  assert.ok(fresh(s) && later.ask([s, t], job));
  const old = touch(s), now = touch(s);
  assert.ok(!fresh(s) && !later.ask([s, t], job));
  assert.equal(arrive(s, old, 's2'), false);
  assert.ok(!later.check() && s.b === 's1');
  assert.ok(arrive(s, now, 's3') && later.check() && !later.check());
  assert.deepEqual(saved, [['s1', 't1'], ['s3', 't1']]);
  touch(t); later.ask([t], job); later.cancel(); arrive(t, t.rev, 't2');
  assert.ok(!later.check() && saved.length === 2);
});
