const test = require('node:test');
const assert = require('node:assert/strict');
const recent = require('../src/recent');

const all = () => true;

test('add puts the new songs first, last saved first, without repeats', () => {
  const list = [{ file: '/m/a.mp3', at: 1 }, { file: '/m/b.mp3', at: 1 }];
  const next = recent.add(list, ['/m/c.mp3', '/m/a.mp3'], 2, all);
  assert.deepEqual(next.map((i) => i.file), ['/m/a.mp3', '/m/c.mp3', '/m/b.mp3']);
  assert.equal(next[0].at, 2);
});

test('add keeps at most 10 songs, the last ones saved', () => {
  const files = Array.from({ length: 12 }, (_, i) => `/m/${i}.mp3`);
  const next = recent.add([], files, 1, all);
  assert.equal(next.length, recent.MAX);
  assert.deepEqual(next.slice(0, 2).map((i) => i.file), ['/m/11.mp3', '/m/10.mp3']);
  assert.equal(next.at(-1).file, '/m/2.mp3');
  assert.equal(recent.add(next, ['/m/new.mp3'], 2, all)[0].file, '/m/new.mp3');
  assert.equal(recent.add(next, ['/m/new.mp3'], 2, all).length, recent.MAX);
});

test('missing songs drop out of the list and the shown list', () => {
  const list = [{ file: '/m/here.mp3', at: 1 }, { file: '/m/gone.mp3', at: 1 }];
  const keep = (file) => file !== '/m/gone.mp3';
  assert.deepEqual(recent.shown(list, keep), ['/m/here.mp3']);
  assert.deepEqual(recent.add(list, [], 2, keep).map((i) => i.file), ['/m/here.mp3']);
});

test('parse turns a damaged recent.json into an empty list', () => {
  for (const text of ['', 'not json', '{}', 'null', '"x"', '[1, null]']) assert.deepEqual(recent.parse(text), [], text);
  const good = [{ file: '/m/a.mp3', at: 5 }];
  assert.deepEqual(recent.parse(JSON.stringify(good)), good);
  // Bad entries are dropped, good ones kept.
  assert.deepEqual(recent.parse(JSON.stringify([...good, { file: 'relative.mp3', at: 1 }, { file: '/m/b.mp3' }, { file: 3, at: 1 }])), good);
});

test('rename changes only the renamed song and keeps its time', () => {
  const list = [{ file: '/m/a.mp3', at: 2 }, { file: '/m/b.mp3', at: 1 }];
  assert.deepEqual(recent.rename(list, '/m/b.mp3', '/m/c.mp3'), [{ file: '/m/a.mp3', at: 2 }, { file: '/m/c.mp3', at: 1 }]);
  assert.deepEqual(recent.rename(list, '/m/x.mp3', '/m/c.mp3'), list);
});

test('rename leaves one row for the new name', () => {
  const list = [{ file: '/m/New.mp3', at: 1 }, { file: '/m/Old.mp3', at: 2 }];
  assert.deepEqual(recent.rename(list, '/m/Old.mp3', '/m/New.mp3'), [{ file: '/m/New.mp3', at: 2 }]);
  assert.deepEqual(recent.rename(list, '/m/Old.mp3', '/m/Old.mp3'), list);
  // Another row for the same file, through another path, goes too.
  const same = (file) => file === '/m/New.mp3' || file === '/link/New.mp3';
  assert.deepEqual(recent.rename([{ file: '/m/Old.mp3', at: 2 }, { file: '/link/New.mp3', at: 1 }], '/m/Old.mp3', '/m/New.mp3', same), [{ file: '/m/New.mp3', at: 2 }]);
});
