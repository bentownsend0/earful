const $ = (id) => document.getElementById(id);
const FORMAT_NAMES = { mp3: 'MP3', m4a: 'M4A', wav: 'WAV', flac: 'FLAC' };

const state = { link: '', format: 'mp3', even: false, trim: null, playlist: false, count: 1, title: null, names: [], details: '' };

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
  show('ready');
  $('link').focus();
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
  if ($('link').value && !force) return;
  const text = (await window.riplay.readClipboard()).trim();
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
  const link = $('link').value.trim();
  if (!link) return setLinkError('Paste a link first.'), $('link').focus();
  if (!looksLikeLink(link)) return setLinkError('That doesn’t look like a link. It should start with https://'), $('link').focus();
  setLinkError('');
  const times = { start: $('trim-start').value, end: $('trim-end').value };
  const checked = await window.riplay.checkTrim(times.start, times.end);
  if (checked.error) return setTrimError(checked.error, checked.field);
  setTrimError('');
  state.link = link;
  state.format = format();
  state.even = $('even').checked;
  // Sent whenever a time is typed, even 0:00 that cuts nothing, so Album chapters don't split the video.
  state.trim = checked.entered ? times : null;
  state.trimLink = times.start.trim() || times.end.trim() ? link : null;
  await start();
}

// ---- Working ----

function setProgress(value, status, detail = '') {
  const bar = $('progress');
  if (value == null) bar.removeAttribute('value'); else bar.value = value;
  if (status && $('work-status').textContent !== status) $('work-status').textContent = status;
  $('work-detail').textContent = detail;
}

async function start() {
  $('work-title').textContent = 'Looking up the link';
  setProgress(null, 'This takes a few seconds.');
  $('cancel').disabled = false;
  show('working');

  // Slow connections can take a while; say so rather than look stuck.
  const slow = setTimeout(() => setProgress(null, 'Still looking. A slow connection can take up to a minute.'), 10_000);
  let info;
  try {
    info = await window.riplay.probe(state.link);
  } catch (err) {
    return fail(readError(err));
  } finally {
    clearTimeout(slow);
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

function askPlaylist(info) {
  const dialog = $('playlist');
  const songs = info.count === 1 ? '1 song' : `${info.count} songs`;
  $('playlist-text').textContent = `“${info.title || 'This playlist'}” has ${songs}. Do you want all of them?`;
  $('playlist-all').textContent = `Convert all ${songs}`;
  $('playlist-one').hidden = !info.singleUrl;
  $('playlist-trim').hidden = !state.trim;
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

$('cancel').addEventListener('click', () => {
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
  // A Playlist, or a video split into one song per Chapter.
  const many = state.playlist || saved > 1;
  $('done-title').textContent = many ? `Saved ${saved} ${saved === 1 ? 'song' : 'songs'}` : 'Saved';
  const missed = state.playlist ? state.count - saved : 0;
  $('done-name').textContent = many
    ? (missed > 0 ? `${missed} couldn’t be converted. They may be private or removed.` : state.title || '')
    : state.names[0];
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
  $('link').value = '';
  setPasteNote(false);
  show('ready');
  $('link').focus();
  fillFromClipboard();
});

// ---- Error ----

function fail({ message, details }) {
  $('error-message').textContent = message;
  state.details = `Riplay error\nLink: ${state.link}\nFormat: ${state.format}\n\n${message}\n\n${details || ''}`;
  $('copy-details').textContent = 'Copy details for whoever helps you';
  show('error');
}

$('retry').addEventListener('click', () => start());
$('different').addEventListener('click', () => { show('ready'); $('link').select(); });
$('copy-details').addEventListener('click', async () => {
  await window.riplay.copy(state.details);
  $('copy-details').textContent = 'Copied. Paste it into an email or message.';
});

$('open-folder').addEventListener('click', async () => notice(await window.riplay.openFolder()));

showRecent();
fillFromClipboard().then(() => $('link').focus());
