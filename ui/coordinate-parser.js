(function (scope) {
  'use strict';

  const number = '[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[eE][+-]?\\d+)?';
  const numeric = new RegExp(`^${number}$`);
  const assignment = new RegExp(`([xyz])\\s*[:=]\\s*(${number})`, 'ig');
  const separator = /^[\s,;|]*$/;

  function commandForCoordinate(coordinate) {
    return `svrcmd SetMyLocation "${coordinate.x},${coordinate.y},${coordinate.z}"`;
  }

  function parseLine(value) {
    const line = value.trim();
    if (!line || /^[xyz](?:[\s,;|]+[xyz]){2}$/i.test(line)) return { coordinates: [], error: '' };
    const coordinates = [];
    if (/[xyz]\s*[:=]/i.test(line)) {
      assignment.lastIndex = 0;
      let position = 0;
      let group = {};
      for (const match of line.matchAll(assignment)) {
        if (!separator.test(line.slice(position, match.index))) return { coordinates: [], error: '坐标格式无效' };
        const axis = match[1].toLowerCase();
        if (Object.hasOwn(group, axis)) return { coordinates: [], error: `重复的 ${axis.toUpperCase()} 坐标` };
        group[axis] = match[2];
        if (Object.keys(group).length === 3) {
          coordinates.push({ x: group.x, y: group.y, z: group.z });
          group = {};
        }
        position = match.index + match[0].length;
      }
      if (!separator.test(line.slice(position))) return { coordinates: [], error: '坐标格式无效' };
      if (Object.keys(group).length) return { coordinates: [], error: '缺少 X、Y 或 Z 坐标' };
      if (coordinates.length) return { coordinates, error: '' };
    } else {
      const values = line.split(/[\s,;|]+/).filter(Boolean);
      if (values.length && values.length % 3 === 0 && values.every(value => numeric.test(value))) {
        for (let index = 0; index < values.length; index += 3) {
          coordinates.push({ x: values[index], y: values[index + 1], z: values[index + 2] });
        }
        return { coordinates, error: '' };
      }
    }
    return { coordinates: [], error: '需要完整的 X、Y、Z 数值坐标' };
  }

  function parseCoordinateInput(input) {
    const entries = [], errors = [], rows = [];
    String(input ?? '').split(/\r\n|\n|\r/).forEach((source, row) => {
      const parsed = parseLine(source);
      if (parsed.error) {
        const error = { line: row + 1, message: parsed.error, source };
        errors.push(error);
        rows.push({ ...error, error: parsed.error });
      }
      parsed.coordinates.forEach((coordinate, index) => {
        const entry = {
          line: row + 1,
          index: index + 1,
          coordinate,
          source: `x=${coordinate.x} y=${coordinate.y} z=${coordinate.z}`,
          command: commandForCoordinate(coordinate),
        };
        entries.push(entry);
        rows.push(entry);
      });
    });
    return { entries, rows, coordinates: entries.map(entry => entry.coordinate), commands: entries.map(entry => entry.command), errors };
  }

  const api = { parseCoordinateInput, commandForCoordinate };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (scope) scope.coordinateConverter = api;
})(typeof window !== 'undefined' ? window : null);
