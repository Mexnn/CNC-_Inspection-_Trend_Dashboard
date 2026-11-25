import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadMigration } from './website-migration.mjs';
import { fixtureStationManifest } from './station-serving-fixture.mjs';
import * as stationServing from './station-serving.mjs';

test('binds the reviewed physical station schema into the migration digest', () => {
  const manifest = fixtureStationManifest();
  const migration = loadMigration(manifest);
  assert.equal(migration.version, 'factory-v2-sec325-v1');
  assert.equal(migration.tables, 24);
  assert.equal(migration.views, 7);
  assert.match(migration.body, /CREATE TABLE factory_v2\.center_inspection[\s\S]*"c5_x_actual" numeric/);
  assert.match(migration.body, /CREATE TABLE factory_v2\.arm_inspection[\s\S]*"a9_pin_choice" smallint/);
  assert.match(migration.body, /CREATE TABLE factory_v2\.boom_inspection[\s\S]*"boom_test_min" numeric/);
  assert.doesNotMatch(migration.body, /"c5_x_std"/);
  assert.notEqual(migration.sha256, loadMigration({ ...manifest, sourceDigest: 'c'.repeat(64) }).sha256);
});

test('refuses an injected identifier, an unverified form, and an ambiguous column binding', () => {
  for (const edit of [
    manifest => { manifest.stations.center.points[0].id = 'x"; SELECT 1'; },
    manifest => { manifest.stations.center.publication = '1'; },
    manifest => { manifest.stations.center.points.push(manifest.stations.center.points[0]); },
    manifest => { manifest.stations.arm.points[0].bindings.max = manifest.stations.center.points[0].bindings.actual; },
    manifest => { manifest.stations.boom.originalFormId = 893; },
  ]) {
    const manifest = fixtureStationManifest();
    edit(manifest);
    assert.throws(() => loadMigration(manifest), /WEBSITE_MIGRATION_STATION_MANIFEST/);
  }
});

test('plans a station-only additive upgrade and rejects destructive or conflicting evolution', () => {
  const previous = fixtureStationManifest();
  const next = fixtureStationManifest();
  next.stations.center.schemaVersion = 'fixture-v2';
  next.stations.center.points[0].bindings.max = next.stations.center.points[0].bindings.actual;
  const plan = stationServing.planStationEvolution(previous, next, 'center');
  assert.deepEqual(plan.addedColumns, { c5_x_max: 'numeric' });
  assert.match(plan.body, /ALTER TABLE factory_v2\.center_inspection ADD COLUMN "c5_x_max" numeric/);
  assert.doesNotMatch(plan.body, /ALTER TABLE factory_v2\.(arm|boom)_inspection/);
  delete next.stations.center.points[0].bindings.min;
  assert.throws(() => stationServing.planStationEvolution(previous, next, 'center'), /STATION_ADDITIVE_ONLY/);
  assert.throws(() => stationServing.planStationEvolution(previous, next, 'arm'), /STATION_ADDITIVE_ONLY/);
  const changed = fixtureStationManifest();
  const current = changed.stations.arm.points[0];
  changed.stations.arm.schemaVersion = 'fixture-v2';
  current.kind = 'measurement';
  assert.throws(() => stationServing.planStationEvolution(previous, changed, 'arm'), /STATION_ADDITIVE_ONLY/);
});
