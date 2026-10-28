import assert from 'node:assert/strict';
import { it } from 'node:test';
import { assertQaTarget } from '../support/qa-database.js';

it('rejects project, remote and mismatched QA targets before connecting', () => {
  assert.doesNotThrow(() => assertQaTarget('postgresql://test@127.0.0.1:55438/qa_example', 'qa_example', 'cnc-dashboard:test:example'));
  assert.throws(() => assertQaTarget('postgresql://test@127.0.0.1:55438/CNC-_Inspection-_Trend_Dashboard', 'CNC-_Inspection-_Trend_Dashboard', 'cnc-dashboard:test:example'));
  assert.throws(() => assertQaTarget('postgresql://test@remote.example:55438/qa_example', 'qa_example', 'cnc-dashboard:test:example'));
  assert.throws(() => assertQaTarget('postgresql://test@127.0.0.1:55438/qa_example', 'different', 'cnc-dashboard:test:example'));
  assert.throws(() => assertQaTarget('postgresql://test@127.0.0.1:55438/qa_example', 'qa_example', 'cnc-dashboard:mock:v1'));
});
