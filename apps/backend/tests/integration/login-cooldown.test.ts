import { Admission } from '../../src/modules/admission.js';
import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createLoginCooldown } from '../../src/modules/auth/login-cooldown.js';

it('returns 401-equivalent invalid for the first 50 failures, then 5-minute cooldown at failure 51', async () => {
  let clock = 100_000;
  const limiter = createLoginCooldown('a'.repeat(64), () => clock);
  let calls = 0;
  for (let i = 0; i < 50; i++) {
    const result = await limiter.attempt('00001', async () => { calls++; return null; });
    assert.equal(result.kind, 'invalid', 'The first fifty failed passwords are allowed');
  }
  const fiftyFirst = await limiter.attempt('00001', async () => { calls++; return null; });
  assert.deepEqual(fiftyFirst, { kind: 'cooldown', retryAfterSeconds: 300 });
  const before = await limiter.attempt('00001', async () => { calls++; return 'correct'; });
  assert.deepEqual(before, { kind: 'cooldown', retryAfterSeconds: 300 });
  assert.equal(calls, 51, 'A blocked request must not reach password verification');
  clock += 299_000;
  assert.deepEqual(await limiter.attempt('00001', async () => 'correct'), { kind: 'cooldown', retryAfterSeconds: 1 });
  clock += 1_000;
  assert.deepEqual(await limiter.attempt('00001', async () => 'correct'), { kind: 'authenticated', session: 'correct' });
  assert.equal((await limiter.attempt('00001', async () => null)).kind, 'invalid', 'Cooldown must reset');
});

it('keeps unrelated employees independent even behind the same ingress address', async () => {
  const limiter = createLoginCooldown('b'.repeat(64));
  for (let i = 0; i <= 50; i++) await limiter.attempt('00001', async () => null);
  assert.deepEqual(await limiter.attempt('00002', async () => 'session'), { kind: 'authenticated', session: 'session' });
  assert.equal((await limiter.attempt('00002', async () => null)).kind, 'invalid');
  assert.equal((await limiter.attempt('00001', async () => 'session')).kind, 'cooldown');
});

it('resets failure counter after a successful login and after its 15-minute window', async () => {
  let clock = 0;
  const limiter = createLoginCooldown('c'.repeat(64), () => clock);
  for (let i = 0; i < 49; i++) await limiter.attempt('00003', async () => null);
  assert.equal((await limiter.attempt('00003', async () => 'user')).kind, 'authenticated');
  for (let i = 0; i < 50; i++) assert.equal((await limiter.attempt('00003', async () => null)).kind, 'invalid');
  clock += 900_000;
  assert.equal((await limiter.attempt('00003', async () => null)).kind, 'invalid');
});

it('serializes concurrent attempts per account and never incorrectly blocks a different account', async () => {
  const limiter = createLoginCooldown('d'.repeat(64), Date.now, new Admission(4, 80, 1, 75));
  let calls = 0;
  const results = await Promise.all(Array.from({ length: 75 }, () => limiter.attempt('00004', async () => {
    calls++;
    await Promise.resolve();
    return null;
  })));
  assert.equal(calls, 51);
  assert.deepEqual(results.map(result => result.kind).slice(0, 50), Array(50).fill('invalid'));
  assert.deepEqual(results.map(result => result.kind).slice(50), Array(25).fill('cooldown'));
  assert.equal((await limiter.attempt('00005', async () => 'allowed')).kind, 'authenticated');
});

it('does not count database exceptions as wrong passwords', async () => {
  const limiter = createLoginCooldown('e'.repeat(64));
  await assert.rejects(limiter.attempt('00006', async () => { throw new Error('synthetic database outage'); }), /synthetic database outage/);
  assert.equal((await limiter.attempt('00006', async () => null)).kind, 'invalid');
});

it('accepts a correct password on attempt 51 because only failed passwords count', async () => {
  const limiter = createLoginCooldown('f'.repeat(64));
  for (let i = 0; i < 50; i++) assert.equal((await limiter.attempt('00007', async () => null)).kind, 'invalid');
  assert.deepEqual(await limiter.attempt('00007', async () => 'valid-session'), {
    kind: 'authenticated', session: 'valid-session',
  });
  assert.equal((await limiter.attempt('00007', async () => null)).kind, 'invalid');
});
