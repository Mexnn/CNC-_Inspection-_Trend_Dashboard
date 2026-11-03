import assert from 'node:assert/strict';
import { it } from 'node:test';
import { createLoginFailureMonitor } from '../../src/modules/auth/login-monitor.js';

it('alerts once for a burst of bad credentials without blocking any login', () => {
 let now = 0;
 const monitor = createLoginFailureMonitor('unique-qa-monitor-secret', () => now);
 for (let n = 1; n < 20; n++) assert.equal(monitor.recordFailure('192.0.2.42'), false);
 assert.equal(monitor.recordFailure('192.0.2.42'), true);
 for (let n = 0; n < 60; n++) assert.equal(monitor.recordFailure('192.0.2.42'), false);
 assert.equal(monitor.recordFailure('198.51.100.5'), false);
 now += 15 * 60_000;
 assert.equal(monitor.recordFailure('192.0.2.42'), false);
 for (let n = 0; n < 18; n++) assert.equal(monitor.recordFailure('192.0.2.42'), false);
 assert.equal(monitor.recordFailure('192.0.2.42'), true);
});

it('keeps bounded in-memory keys even with high-cardinality clients', () => {
 const monitor = createLoginFailureMonitor('another-qa-secret');
 for (let n = 1; n < 1024; n++) assert.equal(monitor.recordFailure('192.0.2.'+n), false);
 assert.equal(monitor.recordFailure(undefined), false);
});
