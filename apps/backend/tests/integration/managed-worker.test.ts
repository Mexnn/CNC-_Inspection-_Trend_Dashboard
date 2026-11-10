import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startManagedWorker } from '../../src/managed-worker.js';

test('starts a separate worker and stops only that child on shutdown', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'managed-worker-'));
  const marker = join(dir, 'started');
  const script = join(dir, 'worker.cjs');
  await writeFile(script, `require('fs').writeFileSync(${JSON.stringify(marker)}, 'started'); setInterval(() => {}, 1000);`);
  const worker = startManagedWorker(script);
  try {
    for (let i = 0; i < 100; i++) {
      try { if (await readFile(marker, 'utf8') === 'started') break; } catch { /* wait for child */ }
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    assert.equal(await readFile(marker, 'utf8'), 'started');
    const exited = once(worker, 'exit');
    worker.stop();
    await exited;
    assert.equal(worker.running, false);
  } finally { worker.stop(); await rm(dir, { recursive: true, force: true }); }
});
