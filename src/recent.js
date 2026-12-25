// Recent songs: the last MAX songs Riplay saved, newest first. Pure helpers, so they're unit-testable.
const path = require('node:path');

const MAX = 10;

/** Reads recent.json's text. Anything damaged gives an empty list, never an error. */
function parse(text) {
  let list;
  try { list = JSON.parse(text); } catch { return []; }
  if (!Array.isArray(list)) return [];
  return list.filter((item) => typeof item?.file === 'string' && Number.isFinite(item.at) && path.isAbsolute(item.file));
}

/** Puts this Conversion's files first (last saved first, like the rest), drops ones that fail `keep`, and caps the list. */
function add(list, files, at, keep) {
  const added = [...files].reverse().map((file) => ({ file, at }));
  return [...added, ...list.filter((item) => !files.includes(item.file))].filter((item) => keep(item.file)).slice(0, MAX);
}

/** The files to show: ones that still pass `keep`, at most MAX. */
const shown = (list, keep) => list.filter((item) => keep(item.file)).slice(0, MAX).map((item) => item.file);

module.exports = { MAX, parse, add, shown };
