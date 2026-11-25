const binding = { sheetNumber: 1, clusterId: 1, fieldType: 'InputNumeric' };
const measurement = { id: 'c5_x', kind: 'measurement', bindings: { actual: binding, min: binding }, evidence: 'Isolated fixture' };
const choice = { id: 'a9_pin', kind: 'choice', bindings: { actual: { ...binding, fieldType: 'MultipleChoiceNumber' } }, evidence: 'Isolated fixture' };

export function fixtureStationManifest(sourceDigest = 'a'.repeat(64)) {
  const station = (originalFormId, points) => ({ originalFormId, formId: originalFormId + 5000, formRevision: 2,
    definitionFingerprint: `definition-v1:${'b'.repeat(64)}`, schemaVersion: 'fixture-v1', publication: '2', deleted: false,
    evidence: 'Isolated fixture', points: globalThis.structuredClone(points) });
  return { scope: 'sec325-station-fixture', sourceDigest, stations: {
    center: station(893, [measurement]),
    arm: station(1394, [choice]),
    boom: station(1389, [{ ...measurement, id: 'boom_test' }]),
  } };
}
