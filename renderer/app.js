const $ = (id) => document.getElementById(id);
const FORMAT_NAMES = { mp3: 'MP3', m4a: 'M4A', wav: 'WAV', flac: 'FLAC' };

const state = { link: '', format: 'mp3', even: false, trim: null, playlist: false, count: 1, title: null, names: [], details: '',
  listMode: false, list: null, failures: [], missed: 0, cancelled: false };

function show(screen) {
  for (const id of ['ready', 'working', 'done', 'error']) $(id).hidden = id !== screen;
  notice('');
  if (screen === 'ready') showRecent();
  // Move focus to the new screen's heading so keyboard and screen reader users follow along.
  const heading = $(screen).querySelector('h1');
  if (screen !== 'ready') heading.focus();
}

// Electron wraps errors thrown in the main process; unwrap to the plain message.
function readError(err) {
  const raw = String(err?.message || err).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
  try { return JSON.parse(raw); } catch { return { message: raw, details: raw }; }
}

// Shows a problem Windows had opening something, or clears it.
function notice(message) {
  $('notice').textContent = message || '';
  $('notice').hidden = !message;
}

function backToReady() {
  $('work-link').hidden = true;
  show('ready');
  $(state.listMode ? 'links' : 'link').focus();
}

const looksLikeLink = (text) => /^https?:\/\/\S+$/i.test(text.trim());

// ---- Ready screen ----

const format = () => document.querySelector('input[name="format"]:checked').value;

// Even volume is off until he ticks it, then stays as he left it.
$('even').checked = localStorage.getItem('even') === 'on';
$('even').addEventListener('change', () => localStorage.setItem('even', $('even').checked ? 'on' : 'off'));

document.querySelectorAll('input[name="format"]').forEach((radio) =>
  radio.addEventListener('change', () => { $('convert').textContent = `Convert to ${FORMAT_NAMES[format()]}`; }));

// Point the field only at notes that are showing; screen readers read hidden ones too.
function describeLink() {
  const ids = ['link-note', 'link-error'].filter((id) => !$(id).hidden).join(' ');
  if (ids) $('link').setAttribute('aria-describedby', ids); else $('link').removeAttribute('aria-describedby');
}

function setPasteNote(visible) {
  $('link-note').hidden = !visible;
  describeLink();
}

function setLinkError(message) {
  $('link-error').textContent = message || '';
  $('link-error').hidden = !message;
  describeLink();
  if (message) $('link').setAttribute('aria-invalid', 'true'); else $('link').removeAttribute('aria-invalid');
}

async function fillFromClipboard({ force } = {}) {
  if (($('link').value || state.listMode) && !force) return;
  const turn = formTurn;
  const text = (await window.riplay.readClipboard()).trim();
  // Switched mode, or typed a link, while the clipboard was being read.
  if (turn !== formTurn || state.listMode || $('ready').hidden || ($('link').value && !force)) return;
  if (looksLikeLink(text)) {
    $('link').value = text;
    setPasteNote(force !== true);
    setLinkError('');
    linkChanged();
  } else if (force) {
    setLinkError('There’s no link copied yet. Copy the address of the video or song page first.');
  }
}

$('paste').addEventListener('click', () => fillFromClipboard({ force: true }).then(() => $('link').focus()));
// A trim is for the link it was typed for: a new link after a cancelled or failed Conversion starts without one.
function linkChanged() {
  if (state.trimLink && $('link').value.trim() !== state.trimLink) clearTrim();
}
$('link').addEventListener('input', () => { setPasteNote(false); setLinkError(''); linkChanged(); });
window.addEventListener('focus', () => { if (!$('ready').hidden) fillFromClipboard(); });

// ---- Link list ----

// Bumped whenever the form changes mode or is cleared, so a reply asked for before that is ignored.
let formTurn = 0;

// One Link is the default; Riplay doesn't remember the choice.
function setListMode(on) {
  formTurn += 1;
  state.listMode = on;
  $('one-box').hidden = on;
  $('list-box').hidden = !on;
  $('more-options').hidden = on; // a Link list isn't trimmed
  $('list-toggle').textContent = on ? 'Convert one link' : 'Convert several links';
  setLinkError('');
  setListError('');
  if (on) {
    clearTrim();
    // The link in the single box goes at the top of the list, unless it's already there.
    const one = $('link').value.trim();
    const lines = $('links').value.split(/\r\n|\r|\n/).map((line) => line.trim());
    if (one && !lines.includes(one)) $('links').value = `${one}\n${$('links').value.replace(/^\s+/, '')}`;
    $('links').focus();
  } else {
    $('link').focus();
  }
}

function setListError(message) {
  $('links-error').textContent = message || '';
  $('links-error').hidden = !message;
  if (message) {
    $('links').setAttribute('aria-invalid', 'true');
    $('links').setAttribute('aria-describedby', 'links-error');
  } else {
    $('links').removeAttribute('aria-invalid');
    $('links').removeAttribute('aria-describedby');
  }
}

$('list-toggle').addEventListener('click', () => setListMode(!state.listMode));
$('links').addEventListener('input', () => setListError(''));
// Adds what was copied on a new line, so links can be copied and pasted one at a time.
$('paste-list').addEventListener('click', async () => {
  const turn = formTurn;
  const text = (await window.riplay.readClipboard()).trim();
  if (turn !== formTurn || $('ready').hidden) return;
  if (!text) {
    setListError('There’s nothing copied yet. Copy a link, or a list of links, first.');
  } else {
    const before = $('links').value.replace(/\s+$/, '');
    $('links').value = `${before ? `${before}\n` : ''}${text}\n`;
    setListError('');
  }
  $('links').focus();
});

// ---- More options: Trim ----

const TRIM_BOXES = { start: 'trim-start', end: 'trim-end' };

function setTrimError(message, field) {
  $('trim-error').textContent = message || '';
  $('trim-error').hidden = !message;
  for (const [name, id] of Object.entries(TRIM_BOXES)) {
    const bad = Boolean(message) && name === field;
    if (bad) $(id).setAttribute('aria-invalid', 'true'); else $(id).removeAttribute('aria-invalid');
    if (bad) $(id).setAttribute('aria-describedby', 'trim-error'); else $(id).removeAttribute('aria-describedby');
  }
  if (message) {
    $('more-options').open = true;
    $(TRIM_BOXES[field]).focus();
  }
}

for (const id of Object.values(TRIM_BOXES)) $(id).addEventListener('input', () => setTrimError(''));

// Cleared after each Conversion, so a trim isn't used on the next link by mistake.
function clearTrim() {
  state.trimLink = null;
  $('trim-start').value = '';
  $('trim-end').value = '';
  $('more-options').open = false;
  setTrimError('');
}

// One Conversion at a time, even if Convert is pressed twice before the times are checked.
let submitting = false;
$('form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (submitting) return;
  submitting = true;
  try { await submit(); } finally { submitting = false; }
});

async function submit() {
  if (state.listMode) return submitList();
  const link = $('link').value.trim();
  if (!link) return setLinkError('Paste a link first.'), $('link').focus();
  if (!looksLikeLink(link)) return setLinkError('That doesn’t look like a link. It should start with https://'), $('link').focus();
  setLinkError('');
  const times = { start: $('trim-start').value, end: $('trim-end').value };
  const turn = formTurn;
  const checked = await window.riplay.checkTrim(times.start, times.end);
  // Switched to a Link list, or the link or times changed, while they were being checked.
  if (turn !== formTurn || $('link').value.trim() !== link || $('trim-start').value !== times.start || $('trim-end').value !== times.end) return;
  if (checked.error) return setTrimError(checked.error, checked.field);
  setTrimError('');
  state.link = link;
  state.format = format();
  state.even = $('even').checked;
  // Sent whenever a time is typed, even 0:00 that cuts nothing, so Album chapters don't split the video.
  state.trim = checked.entered ? times : null;
  state.trimLink = times.start.trim() || times.end.trim() ? link : null;
  state.list = null;
  await start();
}

async function submitList() {
  const text = $('links').value;
  const turn = formTurn;
  const checked = await window.riplay.checkLinks(text);
  // Switched to one link, or changed the list, while it was being checked.
  if (turn !== formTurn || $('links').value !== text || $('ready').hidden) return;
  if (checked.error) {
    setListError(checked.error);
    return $('links').focus();
  }
  setListError('');
  state.list = checked.links;
  state.format = format();
  state.even = $('even').checked;
  state.trim = null;
  await startList();
}

// ---- Working ----

function setProgress(value, status, detail = '') {
  const bar = $('progress');
  if (value == null) bar.removeAttribute('value'); else bar.value = value;
  if (status && $('work-status').textContent !== status) $('work-status').textContent = status;
  $('work-detail').textContent = detail;
}

// Looks up a Link, saying so if a slow connection makes it take a while.
async function lookUp(link, inList = false) {
  $('work-title').textContent = 'Looking up the link';
  setProgress(null, 'This takes a few seconds.');
  const slow = setTimeout(() => setProgress(null, 'Still looking. A slow connection can take up to a minute.'), 10_000);
  try {
    return await window.riplay.probe(link, inList);
  } finally {
    clearTimeout(slow);
  }
}

async function start() {
  $('cancel').disabled = false;
  $('work-link').hidden = true;
  state.cancelled = false;
  show('working');
  let info;
  try {
    info = await lookUp(state.link);
  } catch (err) {
    return fail(readError(err));
  }
  if (info.cancelled) return backToReady();

  state.title = info.title;
  state.count = info.count;
  state.playlist = false;
  if (info.isPlaylist) {
    const choice = await askPlaylist(info);
    if (choice === 'cancel') return backToReady();
    state.playlist = choice === 'all';
    if (!state.playlist) state.title = null;
  }
  await convert();
}

const songCount = (n) => (n === 1 ? '1 song' : `${n} songs`);

function askPlaylist(info) {
  $('playlist-title').textContent = 'This link is a playlist';
  $('playlist-text').textContent = `“${info.title || 'This playlist'}” has ${songCount(info.count)}. Do you want all of them?`;
  $('playlist-all').textContent = `Convert all ${songCount(info.count)}`;
  $('playlist-one').textContent = 'Just this song';
  $('playlist-one').hidden = !info.singleUrl;
  $('playlist-trim').hidden = !state.trim;
  return showPlaylistDialog();
}

// Asked once for a whole Link list with Playlists in it.
function askListPlaylists(found) {
  const lists = found.filter(({ info }) => info.isPlaylist);
  const total = found.reduce((sum, { info }) => sum + (info.isPlaylist ? info.count : 1), 0);
  const which = lists.length === 1 ? 'One of them is a playlist' : `${lists.length} of them are playlists`;
  $('playlist-title').textContent = lists.length === 1 ? 'One link is a playlist' : 'Some links are playlists';
  $('playlist-text').textContent = `${found.length} links, ${songCount(total)} in all. ${which}. Do you want all the songs?`;
  $('playlist-all').textContent = `Convert all ${songCount(total)}`;
  $('playlist-one').textContent = lists.length === 1 ? 'Just one song from the playlist' : 'Just one song from each playlist';
  $('playlist-one').hidden = !lists.every(({ info }) => info.singleUrl);
  $('playlist-trim').hidden = true;
  return showPlaylistDialog();
}

function showPlaylistDialog() {
  const dialog = $('playlist');
  dialog.returnValue = '';
  dialog.showModal();
  return new Promise((resolve) => dialog.addEventListener('close', () => resolve(dialog.returnValue || 'cancel'), { once: true }));
}

const formatName = () => FORMAT_NAMES[state.format];

window.riplay.onProgress((update) => {
  const playlist = state.playlist && update.count > 1;
  const index = update.index || 1;
  const prefix = playlist ? `Song ${index} of ${update.count}: ` : '';
  // Downloading fills the first 85% of each song, turning it into the Format the rest.
  const songShare = update.type === 'downloading' ? (update.fraction ?? 0) * 0.85 : update.done ? 1 : 0.9;
  const value = playlist ? (index - 1 + songShare) / update.count : songShare;
  if (update.type === 'trimming') return setProgress(null, 'Trimming the song');
  if (update.type === 'splitting') return setProgress(null, `Splitting into ${update.count} songs`);
  if (update.type === 'levelling') {
    const which = update.count > 1 ? `Song ${update.index} of ${update.count}: ` : '';
    return setProgress(null, `${which}Making the volume even`);
  }
  if (update.type === 'downloading') {
    // Unknown size: keep the needle sweeping rather than show an empty dial.
    if (update.fraction == null) return setProgress(null, `${prefix}Downloading`);
    const percent = update.fraction == null ? '' : `${Math.round(update.fraction * 100)}%`;
    setProgress(value, `${prefix}Downloading`, percent);
  } else {
    setProgress(value, `${prefix}Turning it into ${formatName()}`);
  }
});

async function convert() {
  $('work-title').textContent = state.title || (state.playlist ? 'Your playlist' : 'Your song');
  setProgress(0, 'Starting');
  try {
    const result = await window.riplay.convert({ link: state.link, format: state.format, playlist: state.playlist, even: state.even, trim: state.trim });
    if (result.cancelled) return backToReady();
    // Start at turned out to be past the end of the song as downloaded.
    if (result.trimError) {
      backToReady();
      return setTrimError(result.trimError, result.field);
    }
    state.names = result.names;
    state.song = result.song;
    finish();
  } catch (err) {
    fail(readError(err));
  }
}

// A Link list: look up every Link, ask once about Playlists, then convert them in order. A Link that fails is
// listed on the done screen and the rest carry on. Cancel stops the whole list; songs already saved are kept.
async function startList() {
  const links = state.list;
  const count = (link) => `Link ${links.indexOf(link) + 1} of ${links.length}`;
  Object.assign(state, { failures: [], missed: 0, names: [], song: null, cancelled: false, link: links[0] });
  $('cancel').disabled = false;
  $('work-link').hidden = false;
  show('working');
  const found = [];
  for (const [i, link] of links.entries()) {
    if (state.cancelled) return backToReady();
    $('work-link').textContent = count(link);
    try {
      const info = await lookUp(link, i > 0);
      if (info.cancelled) return backToReady();
      found.push({ link, info });
    } catch (err) {
      state.failures.push({ link, ...readError(err) });
    }
  }
  if (state.cancelled) return backToReady();
  let all = false;
  if (found.some(({ info }) => info.isPlaylist)) {
    const choice = await askListPlaylists(found);
    if (choice === 'cancel') return backToReady();
    all = choice === 'all';
  }
  let first = true;
  for (const { link, info } of found) {
    if (state.cancelled) return backToReady();
    $('work-link').textContent = count(link);
    state.playlist = all && info.isPlaylist;
    state.title = state.playlist || !info.isPlaylist ? info.title : null;
    $('work-title').textContent = state.title || (state.playlist ? 'Your playlist' : 'Your song');
    setProgress(0, 'Starting');
    try {
      const result = await window.riplay.convert({ link, format: state.format, playlist: state.playlist, even: state.even, trim: null, list: first ? 'first' : 'next' });
      if (result.cancelled) return backToReady();
      state.names.push(...result.names);
      if (result.failed) state.failures.push({ link, ...result.failed });
      if (state.playlist && !result.failed) state.missed += Math.max(0, info.count - result.names.length);
    } catch (err) {
      state.failures.push({ link, ...readError(err) });
    }
    first = false;
  }
  // Cancel pressed as the last Link finished: the songs are kept, as for any other Link.
  if (state.cancelled) return backToReady();
  $('work-link').hidden = true;
  if (state.names.length === 0) {
    const only = state.failures.length === 1 ? state.failures[0] : null;
    return fail({ message: only ? only.message : 'None of the links worked.' }, listDetails(), only ? [] : state.failures);
  }
  finish();
}

const shorten = (link) => (link.length > 300 ? `${link.slice(0, 300)}\u2026` : link);

// Everything whoever helps him needs, for each Link that didn't work.
function listDetails() {
  // Every failed Link and its reason, with only the end of each log, so all of them fit.
  const each = state.failures.map(({ link, message, details }) => `Link: ${shorten(link)}\n${message}\n${String(details || '').slice(-1500)}`.trim());
  return `Riplay error\nFormat: ${state.format}\n${state.list.length} links, ${state.names.length} songs saved\n\n${each.join('\n\n')}`;
}

// Each Link that didn't work, with its plain reason.
function failureRows(failures) {
  return failures.map(({ link, message }) => {
    const row = document.createElement('li');
    const where = document.createElement('span');
    where.className = 'failed-link';
    where.textContent = link;
    const why = document.createElement('span');
    why.className = 'failed-why';
    why.textContent = message;
    row.append(where, why);
    return row;
  });
}

function showFailed(failures) {
  $('failed').hidden = failures.length === 0;
  $('failed-title').textContent = failures.length === 1 ? 'This link didn’t work' : `These ${failures.length} links didn’t work`;
  $('failed-list').replaceChildren(...failureRows(failures));
  $('copy-failed').textContent = 'Copy details for whoever helps you';
}

$('copy-failed').addEventListener('click', async () => {
  await window.riplay.copy(listDetails());
  $('copy-failed').textContent = 'Copied. Paste it into an email or message.';
});

$('cancel').addEventListener('click', () => {
  state.cancelled = true;
  $('cancel').disabled = true;
  setProgress(null, 'Stopping');
  window.riplay.cancel();
});

// ---- Recent songs ----

async function showRecent() {
  const names = await window.riplay.recent().catch(() => []);
  const list = $('recent-list');
  list.replaceChildren(...names.map((name, index) => {
    const row = document.createElement('li');
    const label = document.createElement('span');
    label.className = 'recent-name';
    label.textContent = name;
    const play = document.createElement('button');
    play.type = 'button';
    play.className = 'small';
    play.textContent = 'Play';
    play.setAttribute('aria-label', `Play ${name}`);
    play.addEventListener('click', async () => notice(await window.riplay.playRecent(index)));
    const where = document.createElement('button');
    where.type = 'button';
    where.className = 'small';
    where.textContent = 'Show in folder';
    where.setAttribute('aria-label', `Show ${name} in folder`);
    where.addEventListener('click', async () => notice(await window.riplay.showRecent(index)));
    row.append(label, play, where);
    return row;
  }));
  $('recent').hidden = names.length === 0;
}

// ---- Done ----

function finish() {
  const saved = state.names.length;
  const list = Boolean(state.list);
  // A Playlist, a video split into one song per Chapter, or a Link list.
  const many = list || state.playlist || saved > 1;
  $('done-title').textContent = many ? `Saved ${songCount(saved)}` : 'Saved';
  const missed = list ? state.missed : state.playlist ? state.count - saved : 0;
  $('done-name').textContent = many
    ? (missed > 0 ? `${missed} from ${list ? 'playlists' : 'the playlist'} couldn’t be converted. They may be private or removed.` : (list ? '' : state.title || ''))
    : state.names[0];
  showFailed(list ? state.failures : []);
  $('play').textContent = many ? 'Play the first song' : 'Play';
  $('done-where').textContent = `${many ? 'They’re' : 'It’s'} in your Music folder, in Riplay.`;
  showRename(state.song);
  clearTrim();
  show('done');
}

// ---- Fix the name (one song only) ----

function showRename(song) {
  $('rename').hidden = !song;
  $('rename').open = false;
  $('rename-artist').value = song?.artist || '';
  $('rename-title').value = song?.title || '';
  $('rename-note').textContent = '';
  setRenameError('');
  $('rename-save').disabled = false;
}

function setRenameError(message) {
  $('rename-error').textContent = message || '';
  $('rename-error').hidden = !message;
  if (message) $('rename-title').setAttribute('aria-describedby', 'rename-error'); else $('rename-title').removeAttribute('aria-describedby');
}

$('rename-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  $('rename-note').textContent = '';
  if (!$('rename-title').value.trim()) {
    setRenameError('Type the song’s title first.');
    return $('rename-title').focus();
  }
  setRenameError('');
  $('rename-save').disabled = true;
  $('rename-save').textContent = 'Saving…';
  $('again').disabled = true; // the reply must land on this song's done screen
  const result = await window.riplay.rename(0, { artist: $('rename-artist').value, title: $('rename-title').value })
    .catch(() => ({ error: 'Riplay couldn’t change the name. The song is still saved under its old name.' }));
  $('rename-save').disabled = false;
  $('rename-save').textContent = 'Save name';
  $('again').disabled = false;
  if (result.error) return setRenameError(result.error);
  state.names = [result.name];
  $('done-name').textContent = result.name;
  $('rename').open = false;
  $('rename-note').textContent = `Name saved: ${result.name}`;
});

$('play').addEventListener('click', async () => notice(await window.riplay.play(0)));
$('show').addEventListener('click', async () => notice(await window.riplay.showFile(0)));
$('again').addEventListener('click', () => {
  formTurn += 1;
  $('link').value = '';
  $('links').value = '';
  setPasteNote(false);
  show('ready');
  setListMode(false); // back to one Link, the default
  fillFromClipboard();
});

// ---- Error ----

function fail({ message, details }, allDetails, failures = []) {
  $('work-link').hidden = true;
  $('error-message').textContent = message;
  // A Link list where every Link failed: each one's reason.
  $('error-failed-box').hidden = failures.length === 0;
  $('error-failed').replaceChildren(...failureRows(failures));
  $('different').textContent = state.list ? 'Change the links' : 'Use a different link';
  state.details = allDetails || `Riplay error\nLink: ${state.link}\nFormat: ${state.format}\n\n${message}\n\n${details || ''}`;
  $('copy-details').textContent = 'Copy details for whoever helps you';
  show('error');
}

$('retry').addEventListener('click', () => (state.list ? startList() : start()));
$('different').addEventListener('click', () => { show('ready'); $(state.listMode ? 'links' : 'link').select(); });
$('copy-details').addEventListener('click', async () => {
  await window.riplay.copy(state.details);
  $('copy-details').textContent = 'Copied. Paste it into an email or message.';
});

$('open-folder').addEventListener('click', async () => notice(await window.riplay.openFolder()));

showRecent();
fillFromClipboard().then(() => $('link').focus());
