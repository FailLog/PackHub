const test = require('node:test');
const assert = require('node:assert/strict');
const { parseCoordinateInput, commandForCoordinate } = require('../electron/coordinate-converter.cjs');

test('parses mixed-case XYZ coordinates and emits commands', () => {
  const result = parseCoordinateInput('X=211 Y=111 Z=1234\nx=-2.5, y=3 z=4');
  assert.deepEqual(result.coordinates, [
    { x: '211', y: '111', z: '1234' },
    { x: '-2.5', y: '3', z: '4' },
  ]);
  assert.deepEqual(result.commands, [
    'svrcmd SetMyLocation "211,111,1234"',
    'svrcmd SetMyLocation "-2.5,3,4"',
  ]);
});

test('supports multiple groups on one line and reports invalid lines', () => {
  const result = parseCoordinateInput('x=1 y=2 z=3 x=4 y=5 z=6\nhello');
  assert.equal(result.coordinates.length, 2);
  assert.equal(result.errors.length, 1);
  assert.equal(result.errors[0].line, 2);
  assert.equal(commandForCoordinate({ x: '1', y: '2', z: '3' }), 'svrcmd SetMyLocation "1,2,3"');
});

test('accepts table cells, bare triples, reordered keys, and keeps later valid rows', () => {
  const result = parseCoordinateInput('x\ty\tz\n1\t2\t3\n4, 5, 6\nZ:9 X:7 Y:8\nX=bad Y=1 Z=2\nx=10 y=11 z=12');
  assert.deepEqual(result.coordinates, [
    { x: '1', y: '2', z: '3' }, { x: '4', y: '5', z: '6' },
    { x: '7', y: '8', z: '9' }, { x: '10', y: '11', z: '12' },
  ]);
  assert.deepEqual(result.errors.map(error => error.line), [5]);
  assert.deepEqual(result.entries.map(entry => [entry.line, entry.index]), [[2, 1], [3, 1], [4, 1], [6, 1]]);
});

test('rejects incomplete, duplicate, and injected coordinate values', () => {
  const result = parseCoordinateInput('x=1 y=2\nx=1 x=2 y=3 z=4\nx=1 y=2 z=3<evil>\nx=1e2 y=-.5 z=+3.25');
  assert.deepEqual(result.errors.map(error => error.line), [1, 2, 3]);
  assert.deepEqual(result.commands, ['svrcmd SetMyLocation "1e2,-.5,+3.25"']);
});

test('keeps invalid source rows for editing while excluding them from commands', () => {
  const source = 'x=111 Y=23 Z=13 DAa\nx=4 y=5 z=6';
  const result = parseCoordinateInput(source);
  assert.deepEqual(result.errors, [{ line: 1, message: '坐标格式无效', source: 'x=111 Y=23 Z=13 DAa' }]);
  assert.deepEqual(result.rows.map(row => [row.line, row.source, row.error || '']), [
    [1, 'x=111 Y=23 Z=13 DAa', '坐标格式无效'],
    [2, 'x=4 y=5 z=6', ''],
  ]);
  assert.deepEqual(result.commands, ['svrcmd SetMyLocation "4,5,6"']);
});
