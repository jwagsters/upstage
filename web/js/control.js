// control.js — operator control surface.
// State machine, cue navigation, BroadcastChannel send.

import { openChannel, MSG } from './shared.js';

const ch = openChannel();

// ── DOM refs ──────────────────────────────────────────────────────────────

const showTitleEl   = document.getElementById('show-title');
const clockEl       = document.getElementById('clock');
const connStatus    = document.getElementById('conn-status');
const connLabel     = document.getElementById('conn-label');
const cueListEl     = document.getElementById('cues');
const nowTypeEl     = document.getElementById('now-type');
const nowLabelEl    = document.getElementById('now-label');
const nowNotesEl    = document.getElementById('now-notes');
const nextTypeEl    = document.getElementById('next-type');
const nextLabelEl   = document.getElementById('next-label-display');
const nextBtnLabel  = document.getElementById('next-label');
const detailContextEl = document.getElementById('detail-context');
const btnNext       = document.getElementById('btn-next');
const btnBack       = document.getElementById('btn-back');
const btnBlackout   = document.getElementById('btn-blackout');
const btnReopenLive = document.getElementById('btn-reopen-live');
const jumpIndicator = document.getElementById('jump-indicator');

// ── Show data ─────────────────────────────────────────────────────────────

let show = null;     // full parsed ShowData from /api/show.json
let cues = [];       // shorthand: show.cues
let themeConfig = null;
let currentIndex = -1;

// Sting state: tracks whether the live tab is awaiting a sting outro.
// 'idle' | 'looping' | 'outro_pending'
let stingState = 'idle';

const STORAGE_KEY = 'upstage_cue_index';

/** Logical pixel size of the real Live tab (iframe + inner mirror this). Default until LIVE_VIEWPORT. */
let programCanvasW = 1920;
let programCanvasH = 1080;

let rerunPreviewScale = () => {};

function syncProgramPreviewDimensions() {
  const iframe = document.getElementById('live-preview-iframe');
  const inner = document.getElementById('live-preview-inner');
  const viewport = document.getElementById('live-preview-viewport');
  const w = programCanvasW;
  const h = programCanvasH;
  if (iframe) {
    iframe.setAttribute('width', String(w));
    iframe.setAttribute('height', String(h));
  }
  if (inner) {
    inner.style.width = `${w}px`;
    inner.style.height = `${h}px`;
  }
  if (viewport && w > 0 && h > 0) {
    viewport.style.aspectRatio = `${w} / ${h}`;
  }
  rerunPreviewScale();
}

function setupProgramPreviewScaler() {
  const viewport = document.getElementById('live-preview-viewport');
  const inner = document.getElementById('live-preview-inner');
  if (!viewport || !inner) return;

  const apply = () => {
    const cw = viewport.clientWidth;
    if (cw <= 0 || programCanvasW <= 0) return;
    const s = cw / programCanvasW;
    inner.style.transform = `scale(${s})`;
  };

  rerunPreviewScale = apply;
  const ro = new ResizeObserver(apply);
  ro.observe(viewport);
  syncProgramPreviewDimensions();
  apply();
}

// ── Boot ──────────────────────────────────────────────────────────────────

async function boot() {
  try {
    show = await fetch('/api/show.json').then(r => r.json());
    cues = show.cues ?? [];
  } catch (e) {
    console.error('Failed to load show data:', e);
    showTitleEl.textContent = 'ERROR: could not load show.json';
    return;
  }

  const title = show.event?.title || show.config?.show_title || 'Upstage';
  showTitleEl.textContent = title;
  document.title = `Control — ${title}`;

  // Load theme config so we know whether sting outro assets exist
  const theme = show.config?.theme ?? 'default';
  try {
    themeConfig = await fetch(`/themes/${theme}/theme.json`).then(r => r.json());
  } catch {
    themeConfig = {};
  }

  buildCueList();
  setupProgramPreviewScaler();

  // Restore position from localStorage, default to cue 0
  const saved = parseInt(sessionStorage.getItem(STORAGE_KEY) ?? '-1', 10);
  gotoCue(saved >= 0 && saved < cues.length ? saved : 0);

  // First heartbeat without waiting 5s for the interval.
  queueMicrotask(() => {
    sendPing();
    updateConnStatus();
  });
}

// ── Cue list ──────────────────────────────────────────────────────────────

const TYPE_ABBR = {
  holding:          'HOLD',
  sponsor_loop:     'SPONS',
  sting:            'STING',
  nameplate:        'NAME',
  category_title:   'CAT',
  shortlist:        'LIST',
  highly_commended: 'HC',
  winner:           'WIN',
  clear:            'CLR',
};

function buildCueList() {
  cueListEl.innerHTML = '';
  for (const cue of cues) {
    const row = document.createElement('div');
    row.className = 'cue-row';
    row.dataset.index = cue.index;
    if (cue.warnings?.length) row.classList.add('has-warning');

    const abbr = TYPE_ABBR[cue.type] ?? cue.type.toUpperCase().slice(0, 5);
    row.innerHTML = `
      <span class="cue-index">${cue.index + 1}</span>
      <span class="cue-type-badge badge-${cue.type}">${abbr}</span>
      <span class="cue-label">${escHtml(cue.label)}</span>`;

    row.addEventListener('click', () => gotoCue(cue.index));
    cueListEl.appendChild(row);
  }
}

function updateCueListHighlight() {
  for (const row of cueListEl.querySelectorAll('.cue-row')) {
    const i = parseInt(row.dataset.index, 10);
    row.classList.toggle('current', i === currentIndex);
    row.classList.toggle('done', i < currentIndex);
  }
  // Scroll current row into view
  const currentRow = cueListEl.querySelector('.cue-row.current');
  if (currentRow) currentRow.scrollIntoView({ block: 'nearest' });
}

// ── Navigation ────────────────────────────────────────────────────────────

function gotoCue(index) {
  if (!cues.length) return;

  // When sting is looping and NEXT is pressed: trigger outro instead of advancing.
  const isForwardStep = index === currentIndex + 1;
  if (stingState === 'looping' && isForwardStep) {
    const cue = cues[currentIndex];
    const sa  = themeConfig?.sting_assets ?? {};
    const outroAsset = cue.type === 'winner' ? sa.winner_outro : sa.hc_outro;
    if (outroAsset) {
      ch.postMessage({ type: MSG.STING_NEXT });
      stingState = 'outro_pending';
      return; // live tab will send STING_DONE when outro ends
    }
    stingState = 'idle'; // no outro — fall through to normal advance
  }

  // Block while outro is playing
  if (stingState === 'outro_pending') return;

  index = Math.max(0, Math.min(cues.length - 1, index));
  currentIndex = index;
  stingState = 'idle';

  sessionStorage.setItem(STORAGE_KEY, index);
  updateCueListHighlight();
  updateNowNext();
  updateDetail();
  sendShowState();
}

// ── Now / Next panel ──────────────────────────────────────────────────────

function updateNowNext() {
  const now  = cues[currentIndex];
  const next = cues[currentIndex + 1] ?? null;

  nowTypeEl.textContent  = now  ? formatType(now.type)  : '';
  nowLabelEl.textContent = now  ? now.label  : '—';
  nowNotesEl.textContent = now?.notes ?? '';

  nextTypeEl.textContent = next ? formatType(next.type) : '';
  nextLabelEl.textContent = next ? next.label : '(end of show)';
  nextBtnLabel.textContent = next ? next.label : '(end)';
}

function formatType(type) {
  return type.replace(/_/g, ' ').toUpperCase();
}

// ── Detail panel ──────────────────────────────────────────────────────────

function updateDetail() {
  const cue = cues[currentIndex];
  if (!cue) { detailContextEl.innerHTML = ''; return; }

  let html = '';

  if (cue.notes) {
    html += `<div class="detail-notes-block">${escHtml(cue.notes)}</div>`;
  }

  // Per-cue warnings
  if (cue.warnings?.length) {
    for (const w of cue.warnings) {
      html += `<div class="detail-warning">⚠ ${escHtml(w)}</div>`;
    }
  }

  if (cue.type === 'nameplate') {
    html += `<h3>Presenter</h3>`;
    html += `<div class="detail-entry">
      <strong>${escHtml(cue.payload?.name ?? '')}</strong><br>
      <span class="company">${escHtml(cue.payload?.title ?? '')}</span>
    </div>`;

  } else if (['category_title', 'shortlist', 'highly_commended', 'winner'].includes(cue.type)) {
    const catId = cue.cat_id;
    const cat = show?.categories?.find(c => c.id === catId);
    if (!cat) { detailContextEl.innerHTML = html; return; }

    const sub = cat.subtitle ? ` <span class="company">/ ${escHtml(cat.subtitle)}</span>` : '';
    html += `<h3>${escHtml(cat.title)}${sub}</h3>`;

    // Sponsor
    if (cat.sponsor) {
      html += `<div class="detail-entry"><span class="company">Sponsored by</span><br><strong>${escHtml(cat.sponsor)}</strong></div>`;
    }

    // HC / Winner info with stats
    if (cat.hc_name) {
      html += `<h3>Highly Commended</h3>`;
      html += `<div class="detail-entry is-hc"><strong>${escHtml(cat.hc_name)}</strong>${formatStats(cat.raw, 'hc')}</div>`;
    }
    html += `<h3>Winner</h3>`;
    if (cat.winner_name) {
      html += `<div class="detail-entry is-winner"><strong>${escHtml(cat.winner_name)}</strong>${formatStats(cat.raw, 'winner')}</div>`;
    } else {
      html += `<div class="detail-warning">⚠ Winner not yet set</div>`;
    }

  } else if (cue.type === 'sponsor_loop') {
    html += `<h3>Sponsors</h3>`;
    for (const s of (show?.sponsors ?? [])) {
      html += `<div class="detail-entry">
        <strong>${escHtml(s.name)}</strong>
        ${s.title ? `<br><span class="company">${escHtml(s.title)}</span>` : ''}
      </div>`;
    }
  }

  detailContextEl.innerHTML = html;
}

function formatStats(raw, prefix) {
  // Pull any keys starting with prefix_ that are numeric (e.g. winner_return, hc_sharpe_ratio)
  const stats = Object.entries(raw ?? {})
    .filter(([k, v]) => k.startsWith(prefix + '_') && typeof v === 'number')
    .map(([k, v]) => {
      const label = k.slice(prefix.length + 1).replace(/_/g, ' ');
      return `${label}: ${v}`;
    });
  if (!stats.length) return '';
  return `<br><span class="company">${stats.join(' &nbsp;·&nbsp; ')}</span>`;
}

// ── BroadcastChannel: send state to live tab ──────────────────────────────

function sendShowState() {
  const cue = cues[currentIndex];
  if (!cue) return;
  ch.postMessage({ type: MSG.SHOW_STATE, cue, show });
  // Mark sting as looping so the next NEXT press can trigger the outro
  if (['winner', 'highly_commended'].includes(cue.type)) {
    stingState = 'looping';
  }
}

// ── BroadcastChannel: receive from live tab ───────────────────────────────
// Heartbeat: control sends PING with monotonic id; live must PONG with the same
// id within ACK_TIMEOUT_MS or we show disconnected. HELLO alone does not count
// as a heartbeat (avoids false green after the live tab is closed).

let lastPongAt = 0;
const TIMEOUT_MS = 12000;
const ACK_TIMEOUT_MS = 2000;

let pingId = 0;
let lastAckedPingId = 0;
let missedRecentPing = false;

function sendPing() {
  pingId += 1;
  const id = pingId;
  ch.postMessage({ type: MSG.PING, t: performance.now(), id });
  setTimeout(() => {
    if (lastAckedPingId < id) {
      missedRecentPing = true;
    }
    updateConnStatus();
  }, ACK_TIMEOUT_MS);
}

ch.addEventListener('message', ev => {
  const m = ev.data;
  if (!m?.type) return;
  switch (m.type) {
    case MSG.PONG: {
      // Embedded program preview iframe also PONGs; never treat it as the real live tab.
      if (m.preview) break;
      lastPongAt = performance.now();
      if (m.id != null) lastAckedPingId = Math.max(lastAckedPingId, m.id);
      else lastAckedPingId = pingId;
      missedRecentPing = false;
      updateConnStatus();
      break;
    }
    case MSG.HELLO:
      if (m.from === 'live-preview') break;
      // Live tab (re)loaded — verify path with an immediate ping; do not mark
      // connected until a PONG returns.
      sendPing();
      break;
    case MSG.SYNC_REQUEST:
      sendShowState();
      break;
    case MSG.LIVE_VIEWPORT: {
      if (m.preview) break;
      const w = Math.round(Number(m.w));
      const h = Math.round(Number(m.h));
      if (!Number.isFinite(w) || !Number.isFinite(h) || w < 8 || h < 8) break;
      if (w > 16384 || h > 16384) break;
      programCanvasW = w;
      programCanvasH = h;
      syncProgramPreviewDimensions();
      break;
    }
    case MSG.EFFECTS_ENDED:
      break;
    case MSG.STING_DONE:
      stingState = 'idle';
      gotoCue(currentIndex + 1);
      break;
  }
});

// ── Connection status ─────────────────────────────────────────────────────

function updateConnStatus() {
  const pongRecent = performance.now() - lastPongAt < TIMEOUT_MS;
  const ok = pongRecent && !missedRecentPing;
  connStatus.className = ok ? 'connected' : 'disconnected';
  connLabel.textContent = ok ? 'Live' : 'Disconnected';
}

setInterval(() => {
  sendPing();
  updateConnStatus();
}, 5000);

// Refresh indicator every second so a missed ping shows red without waiting
// for the next interval tick (also helps after tab focus changes).
setInterval(updateConnStatus, 1000);

// ── Clock ─────────────────────────────────────────────────────────────────

function tickClock() {
  const now = new Date();
  clockEl.textContent = now.toLocaleTimeString('en-GB'); // 24h HH:MM:SS
}
tickClock();
setInterval(tickClock, 1000);

// ── Keyboard handling ─────────────────────────────────────────────────────

let jumpBuffer = '';
let jumpTimer  = null;

function clearJump() {
  jumpBuffer = '';
  jumpIndicator.style.display = 'none';
  jumpIndicator.textContent = '';
}

function commitJump() {
  const n = parseInt(jumpBuffer, 10);
  clearJump();
  if (!isNaN(n) && n >= 1 && n <= cues.length) {
    gotoCue(n - 1); // display is 1-based, index is 0-based
  }
}

document.addEventListener('keydown', e => {
  // Don't intercept if focus is inside an input/textarea
  if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement.tagName)) return;

  switch (e.key) {
    // NEXT
    case ' ':
    case 'ArrowRight':
    case 'ArrowDown':
    case 'PageDown':
      e.preventDefault();
      clearJump();
      gotoCue(currentIndex + 1);
      break;

    // BACK
    case 'ArrowLeft':
    case 'ArrowUp':
    case 'PageUp':
      e.preventDefault();
      clearJump();
      gotoCue(currentIndex - 1);
      break;

    // Numeric jump: accumulate digits, commit on Enter
    case 'Enter':
      if (jumpBuffer) commitJump();
      break;

    case 'Escape':
      clearJump();
      break;

    case 'b':
    case 'B':
      e.preventDefault();
      ch.postMessage({ type: MSG.BLACKOUT_TOGGLE });
      break;

    default:
      if (e.key >= '0' && e.key <= '9' && !e.ctrlKey && !e.metaKey) {
        jumpBuffer += e.key;
        jumpIndicator.textContent = `→ cue ${jumpBuffer}`;
        jumpIndicator.style.display = 'block';
        clearTimeout(jumpTimer);
        jumpTimer = setTimeout(clearJump, 3000);
      }
  }
});

// 300ms debounce on NEXT button to prevent double-fire from spacebar
let nextDebounce = false;
btnNext.addEventListener('click', () => {
  if (nextDebounce) return;
  nextDebounce = true;
  gotoCue(currentIndex + 1);
  setTimeout(() => { nextDebounce = false; }, 300);
});

btnBack.addEventListener('click', () => gotoCue(currentIndex - 1));

btnBlackout?.addEventListener('click', () => {
  ch.postMessage({ type: MSG.BLACKOUT_TOGGLE });
});

btnReopenLive?.addEventListener('click', () => {
  const url = `${window.location.origin}/live.html`;
  window.open(url, '_blank', 'noopener,noreferrer');
});

// ── Helpers ───────────────────────────────────────────────────────────────

function escHtml(str) {
  if (str == null) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ── Go ────────────────────────────────────────────────────────────────────

boot();
