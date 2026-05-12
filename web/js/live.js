// live.js — layer stack, theme loading, slide rendering, sting player.

import { openChannel, MSG, fetchTemplate, applyTemplate } from './shared.js';

const ch = openChannel();

// Embedded in control panel: same renderer, scaled down; must not affect
// connection heartbeat (see control.js PONG / HELLO handling).
const PREVIEW_MODE = new URLSearchParams(window.location.search).has('preview');

let liveViewportReportRaf = 0;

/** Coalesced: real live tab reports inner dimensions for control preview scaling. */
function scheduleReportLiveViewport() {
  if (PREVIEW_MODE) return;
  if (liveViewportReportRaf) return;
  liveViewportReportRaf = requestAnimationFrame(() => {
    liveViewportReportRaf = 0;
    const w = Math.round(window.innerWidth);
    const h = Math.round(window.innerHeight);
    if (w < 1 || h < 1) return;
    ch.postMessage({ type: MSG.LIVE_VIEWPORT, w, h, preview: false });
  });
}

if (!PREVIEW_MODE) {
  window.addEventListener('resize', scheduleReportLiveViewport);
  document.addEventListener('fullscreenchange', scheduleReportLiveViewport);
  window.visualViewport?.addEventListener('resize', scheduleReportLiveViewport);
  window.addEventListener('orientationchange', () => {
    setTimeout(scheduleReportLiveViewport, 250);
  });
}

// ── DOM refs ──────────────────────────────────────────────────────────────

const bgEl      = document.getElementById('bg');
const fxBgEl    = document.getElementById('fx-bg');    // looping bg_winner / bg_hc
const fxStingEl = document.getElementById('fx-sting'); // three-phase sting
const contentEl = document.getElementById('content');
const blackout  = document.getElementById('blackout');
const overlay   = document.getElementById('launch-overlay');
const launchBtn = document.getElementById('launch-btn');

if (PREVIEW_MODE) {
  document.documentElement.classList.add('live-preview');
  overlay?.remove();
}

// ── Module state ──────────────────────────────────────────────────────────

let showData    = null;
let themeConfig = null;
let themeName   = 'default';
let activeSponsorLoop = null;

// ── Boot ──────────────────────────────────────────────────────────────────

async function boot() {
  try {
    showData = await fetch('/api/show.json').then(r => r.json());
  } catch (e) {
    console.error('[live] failed to load show data:', e);
    return;
  }
  themeName = showData?.config?.theme ?? 'default';
  await loadTheme(themeName);
  startBackground();
  ch.postMessage({ type: MSG.HELLO, from: PREVIEW_MODE ? 'live-preview' : 'live-page-load' });
  ch.postMessage({ type: MSG.SYNC_REQUEST });
  if (!PREVIEW_MODE) scheduleReportLiveViewport();
}

// ── Theme loading ─────────────────────────────────────────────────────────

async function loadTheme(name) {
  try {
    themeConfig = await fetch(`/themes/${name}/theme.json`).then(r => r.json());
  } catch {
    console.warn(`[live] no theme.json for "${name}"`);
    themeConfig = {};
  }
  const link = document.createElement('link');
  link.rel  = 'stylesheet';
  link.href = `/themes/${name}/theme.css`;
  document.head.appendChild(link);
}

// ── Background ────────────────────────────────────────────────────────────

function videoUrl(key) {
  const path = showData?.config?.raw?.videos?.[key];
  return path ? `/${path}` : null;
}

function startBackground() {
  const src = videoUrl('bg_main') ?? '/assets/videos/bg_main.mp4';
  bgEl.src  = src;
  bgEl.loop = true;
  bgEl.muted = true;
  bgEl.play().catch(() => {});
}

// ── Launch gesture ────────────────────────────────────────────────────────

if (!PREVIEW_MODE && launchBtn) {
  launchBtn.addEventListener('click', async () => {
    overlay?.remove();
    bgEl.muted = false;
    bgEl.play().catch(() => {});
    try {
      await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    } catch (e) {
      console.warn('[live] fullscreen refused:', e);
    }
    ch.postMessage({ type: MSG.HELLO, from: 'live' });
    ch.postMessage({ type: MSG.SYNC_REQUEST });
    scheduleReportLiveViewport();
  });
}

// ── Blackout ──────────────────────────────────────────────────────────────

function setBlackout(active) {
  blackout.classList.toggle('active', active);
}

document.addEventListener('keydown', e => {
  if (e.key === 'b' || e.key === 'B') blackout.classList.toggle('active');
});

// ── Effects: bg slot (bg_winner / bg_hc) ─────────────────────────────────

function playFxBg(src, loop = true) {
  fxBgEl.src = src;
  fxBgEl.loop = loop;
  fxBgEl.currentTime = 0;
  if (PREVIEW_MODE) fxBgEl.muted = true;
  fxBgEl.play().catch(() => {});
}

function stopFxBg() {
  fxBgEl.pause();
  fxBgEl.removeAttribute('src');
  fxBgEl.load();
}

// ── Effects: sting slot ───────────────────────────────────────────────────

function playFxSting(src, loop = false) {
  fxStingEl.src = src;
  fxStingEl.loop = loop;
  fxStingEl.currentTime = 0;
  fxStingEl.muted = !!PREVIEW_MODE;
  fxStingEl.play().catch(() => {});
}

function stopFxSting() {
  fxStingEl.pause();
  fxStingEl.removeAttribute('src');
  fxStingEl.load();
  fxStingEl.onended = null;
}

// ── Sting player ──────────────────────────────────────────────────────────
// Manages the intro → loop → outro state machine for HC/winner reveals.
// Used as a plain object — call stingPlayer.start() / .triggerOutro().
// For shows without three-phase assets the methods are no-ops.

const stingPlayer = {
  state: 'idle', // idle | intro | loop | outro
  _outroAsset: null,
  _onDone: null,

  start(assets, onContentReady, onDone) {
    this.stop();
    this._outroAsset = assets?.outro || null;
    this._onDone     = onDone || null;
    const intro = assets?.intro;
    if (intro) {
      this.state = 'intro';
      playFxSting(intro, false);
      fxStingEl.onended = () => this._startLoop(assets, onContentReady);
    } else {
      this._startLoop(assets, onContentReady);
    }
  },

  _startLoop(assets, onContentReady) {
    this.state = 'loop';
    const loop = assets?.loop;
    if (loop) {
      playFxSting(loop, true);
      fxStingEl.onended = null;
    } else {
      stopFxSting();
    }
    onContentReady?.();
  },

  // Called when operator presses NEXT during loop.
  // Returns true if it handled the transition (outro available),
  // false if the caller should advance the cue normally.
  triggerOutro() {
    if (this.state !== 'loop') return false;
    if (!this._outroAsset) {
      this.stop();
      return false; // no outro — caller advances normally
    }
    this.state = 'outro';
    playFxSting(this._outroAsset, false);
    fxStingEl.onended = () => {
      this.state = 'idle';
      stopFxSting();
      this._onDone?.();
    };
    return true;
  },

  stop() {
    this.state = 'idle';
    this._outroAsset = null;
    this._onDone = null;
    stopFxSting();
  },

  get isLooping() { return this.state === 'loop'; },
  get isIdle()    { return this.state === 'idle'; },
};

// ── BroadcastChannel ──────────────────────────────────────────────────────

ch.addEventListener('message', ev => {
  const m = ev.data;
  if (!m?.type) return;
  switch (m.type) {
    case MSG.BLACKOUT_TOGGLE:
      if (typeof m.active === 'boolean') setBlackout(m.active);
      else blackout.classList.toggle('active');
      break;
    case MSG.PING:
      ch.postMessage({ type: MSG.PONG, t: m.t, id: m.id, preview: PREVIEW_MODE });
      break;
    case MSG.SHOW_STATE:
      // If sting is looping and a new SHOW_STATE arrives (e.g. because this
      // show has no outro), clear the sting and render the new cue directly.
      if (stingPlayer.isLooping) stingPlayer.stop();
      renderState(m);
      break;
    case MSG.STING_NEXT:
      // Control tab asked us to trigger the sting outro.
      const handled = stingPlayer.triggerOutro();
      if (!handled) {
        // No outro to play — tell control we're done immediately.
        ch.postMessage({ type: MSG.STING_DONE });
      }
      break;
    case MSG.PLAY_EFFECTS:
      playFxSting(m.src, m.loop ?? false);
      break;
    case MSG.STOP_EFFECTS:
      stingPlayer.stop();
      break;
    case MSG.CROSSFADE_BG:
      crossfadeBg(m.src, m.duration_ms ?? 1000);
      break;
  }
});

// ── Slide lifecycle ───────────────────────────────────────────────────────

function clearSlide() {
  if (activeSponsorLoop != null) {
    clearInterval(activeSponsorLoop);
    activeSponsorLoop = null;
  }
  stingPlayer.stop();
  stopFxBg();
  contentEl.innerHTML = '';
}

async function renderState(m) {
  const cue = m.cue;
  if (!cue) return;
  if (m.show) showData = m.show;

  clearSlide();

  // Start bg effects for HC/winner
  if (cue.type === 'winner') {
    const src = videoUrl('bg_winner');
    if (src) playFxBg(src, true);
  } else if (cue.type === 'highly_commended') {
    const src = videoUrl('bg_hc');
    if (src) playFxBg(src, true);
  }

  switch (cue.type) {
    case 'holding':          await renderHolding(cue);           break;
    case 'clear':                                                 break;
    case 'nameplate':        await renderNameplate(cue);         break;
    case 'category_title':   await renderCategoryTitle(cue);     break;
    case 'shortlist':        await renderShortlist(cue);         break;
    case 'sponsor_loop':     renderSponsorLoop();                break;
    case 'sting':            renderSting();                      break;
    case 'highly_commended': await renderReveal(cue, 'hc');     break;
    case 'winner':           await renderReveal(cue, 'winner');  break;
    default:
      console.warn('[live] unknown cue type:', cue.type);
  }
}

// ── Slide type renderers ──────────────────────────────────────────────────

async function renderHolding(cue) {
  const html = await fetchTemplate(themeName, 'holding');
  const ctx  = buildBaseContext(cue);
  contentEl.innerHTML = applyTemplate(html, ctx, themeConfig?.field_map);
}

async function renderNameplate(cue) {
  const p   = cue.payload ?? {};
  const html = await fetchTemplate(themeName, 'nameplate');
  const ctx  = buildBaseContext(cue);
  const el   = htmlToElement(applyTemplate(html, ctx, themeConfig?.field_map));

  const photoWrap = el.querySelector('.nameplate-photo-wrap');
  if (photoWrap && p.name) {
    tryImageSrc('presenters', p.name,
      img => { img.className = 'nameplate-photo'; img.alt = p.name; photoWrap.appendChild(img); },
      ()  => photoWrap.appendChild(makePhotoPlaceholder())
    );
  } else if (photoWrap) {
    photoWrap.appendChild(makePhotoPlaceholder());
  }

  contentEl.appendChild(el);
}

async function renderCategoryTitle(cue) {
  const html = await fetchTemplate(themeName, 'category_title');
  const ctx  = buildBaseContext(cue);
  contentEl.innerHTML = applyTemplate(html, ctx, themeConfig?.field_map);
}

async function renderShortlist(cue) {
  const p       = cue.payload ?? {};
  const entries = p.entries ?? [];
  const html    = await fetchTemplate(themeName, 'shortlist');
  const ctx     = buildBaseContext(cue);
  const el      = htmlToElement(applyTemplate(html, ctx, themeConfig?.field_map));

  const list   = el.querySelector('.entry-list');
  const tplEl  = el.querySelector('template.entry-tpl');
  const logoMode = themeConfig?.shortlist_display_mode === 'logo';

  if (list && tplEl) {
    const count   = entries.length;
    const stagger = showData?.config?.timing?.shortlist_stagger_ms ?? 500;
    if (count >= 5) list.classList.add('col-2');
    list.classList.add(`count-${count}`);
    if (logoMode) list.classList.add('entry-list--logo');

    const fieldMap = themeConfig?.field_map ?? {};
    entries.forEach((entry, i) => {
      const clone = tplEl.content.cloneNode(true);
      const item  = clone.querySelector('.entry-item');
      if (item) {
        item.style.setProperty('--i', i);
        item.style.setProperty('--stagger', `${stagger}ms`);
        if (logoMode) fillLogoEntry(item, entry.raw ?? entry, fieldMap);
        else fillEntryFields(item, entry.raw ?? entry, fieldMap);
      }
      list.appendChild(clone);
    });
    tplEl.remove();
  }

  if (p.sponsor) {
    const badge = makeSponsorBadge(p.sponsor, 'Sponsored by');
    if (badge) el.appendChild(badge);
  }

  contentEl.appendChild(el);
}

function renderSponsorLoop() {
  const sponsors   = showData?.sponsors ?? [];
  if (!sponsors.length) return;
  const durationMs = showData?.config?.timing?.sponsor_slide_duration_ms ?? 4000;
  let idx = 0;

  function showSponsor(sponsor) {
    contentEl.innerHTML = '';
    const wrap = document.createElement('div');
    wrap.className = 'slide-sponsor-loop';
    if (sponsor.title) {
      const label = document.createElement('div');
      label.className = 'sponsor-loop-label';
      label.textContent = sponsor.title;
      wrap.appendChild(label);
    }
    tryImageSrc('sponsor_logos', sponsor.name,
      img => { img.className = 'sponsor-loop-img'; img.alt = sponsor.name; wrap.appendChild(img); },
      ()  => wrap.appendChild(makeNameFallback(sponsor.name, 'sponsor-loop-name'))
    );
    contentEl.appendChild(wrap);
  }

  showSponsor(sponsors[0]);
  activeSponsorLoop = setInterval(() => {
    idx = (idx + 1) % sponsors.length;
    showSponsor(sponsors[idx]);
  }, durationMs);
}

function renderSting() {
  // Standalone sting cue: prefer show-specific sting video, fall back to theme config.
  const showSting = videoUrl('sting');
  const themeSting = themeConfig?.sting_assets?.winner_loop
                  || themeConfig?.sting_assets?.category;
  const src = showSting || (themeSting ? `/${themeSting}` : null);
  if (src) playFxSting(src, false);
}

async function renderReveal(cue, kind) {
  const p        = cue.payload ?? {};
  const cat      = showData?.categories?.find(c => c.id === cue.cat_id);
  const raw      = cat?.raw ?? {};
  const flankKey = kind === 'hc' ? 'hc_flanking_fields' : 'winner_flanking_fields';
  const flankFields = themeConfig?.[flankKey] ?? [];

  // Build the slide DOM (hidden at first if sting has an intro)
  const wrap = document.createElement('div');
  wrap.className = `slide-${kind === 'hc' ? 'hc' : 'winner'}`;

  // Category header
  const hdr = document.createElement('div');
  hdr.className = 'cat-header';
  hdr.innerHTML = `
    <div class="cat-title-main">${esc(p.category_title ?? '')}</div>
    <div class="cat-title-sub">${esc(p.category_subtitle ?? '')}</div>`;
  wrap.appendChild(hdr);

  // Stage: [stat] [card] [stat]
  const stage = document.createElement('div');
  stage.className = 'winner-stage';

  if (flankFields[0]) stage.appendChild(makeFlankingStat(flankFields[0], raw));

  const card = document.createElement('div');
  card.className = 'winner-card';
  const shape = themeConfig?.logo_card_shape;
  if (shape && shape !== 'none') {
    card.classList.add(`winner-card--${String(shape).replace(/_/g, '-')}`);
  }
  if (p.recipient) {
    tryImageSrc('logos', p.recipient,
      img => card.appendChild(img),
      ()  => card.appendChild(makeWinnerCardText(p.recipient))
    );
  } else {
    card.appendChild(makeWinnerCardText('(TBD)'));
  }
  stage.appendChild(card);

  if (flankFields[1]) stage.appendChild(makeFlankingStat(flankFields[1], raw));
  wrap.appendChild(stage);

  // Sponsor badge
  if (p.sponsor) {
    const badge = makeSponsorBadge(p.sponsor, 'Sponsored by');
    if (badge) wrap.appendChild(badge);
  }

  // Sting: only run three-phase stings. A bare loop-only asset is treated as
  // a placeholder and will NOT be auto-played on winner/HC cues (otherwise it
  // looks like the background effect is \"playing the sting\").
  const stingAssets = resolveStingAssets(kind);
  const hasLoop = !!stingAssets.loop;
  const hasPhase = !!stingAssets.intro || !!stingAssets.outro;

  if (hasLoop && hasPhase) {
    // Content hidden until sting loop starts
    wrap.style.opacity = '0';
    contentEl.appendChild(wrap);
    stingPlayer.start(
      stingAssets,
      () => { wrap.style.opacity = ''; wrap.style.transition = 'opacity 0.3s'; },
      () => ch.postMessage({ type: MSG.STING_DONE })
    );
  } else {
    // No sting assets — show content immediately
    contentEl.appendChild(wrap);
  }
}

function resolveStingAssets(kind) {
  const sa = themeConfig?.sting_assets ?? {};
  const toUrl = v => (v ? `/${v}` : null);
  if (kind === 'hc') {
    return { intro: toUrl(sa.hc_intro), loop: toUrl(sa.hc_loop), outro: toUrl(sa.hc_outro) };
  }
  return { intro: toUrl(sa.winner_intro), loop: toUrl(sa.winner_loop), outro: toUrl(sa.winner_outro) };
}

// ── Background crossfade ──────────────────────────────────────────────────

function crossfadeBg(src, durationMs) {
  bgEl.style.transition = `opacity ${durationMs}ms ease`;
  bgEl.style.opacity = '0';
  setTimeout(() => {
    bgEl.src = src;
    bgEl.play().catch(() => {});
    bgEl.style.opacity = '1';
  }, durationMs);
}

// ── Helpers ───────────────────────────────────────────────────────────────

function buildBaseContext(cue) {
  const cfg = showData?.config ?? {};
  const raw = cfg.raw ?? {};
  let event_logo = '';
  if (raw.event_logo) {
    const rel = String(raw.event_logo).replace(/^assets\//, '');
    event_logo = `/assets/${rel}`;
  }
  return {
    publisher_name:     cfg.publisher_name ?? raw.publisher_name ?? '',
    publisher_subbrand: cfg.publisher_subbrand ?? raw.publisher_subbrand ?? '',
    show_title:         cfg.show_title ?? showData?.event?.title ?? '',
    event_logo,
    ...(cue.payload ?? {}),
  };
}

function fillEntryFields(item, raw, fieldMap) {
  const primaryEl   = item.querySelector('.entry-primary');
  const secondaryEl = item.querySelector('.entry-secondary');
  if (primaryEl) {
    const key = fieldMap?.fund ?? 'fund';
    primaryEl.textContent = raw[key] ?? raw.fund ?? raw.display_name ?? '';
  }
  if (secondaryEl) {
    const key = fieldMap?.company ?? 'company';
    secondaryEl.textContent = raw[key] ?? raw.company ?? '';
  }
}

function fillLogoEntry(item, raw, fieldMap) {
  const fk = fieldMap?.fund ?? 'fund';
  const ck = fieldMap?.company ?? 'company';
  const fund    = raw[fk] ?? raw.fund ?? raw.display_name ?? '';
  const company = raw[ck] ?? raw.company ?? '';
  const logoName = company || fund;

  item.classList.add('entry-item--logo');
  item.innerHTML = '';

  const wrap = document.createElement('div');
  wrap.className = 'entry-card-wrap';

  const shape = themeConfig?.logo_card_shape ?? 'rounded-rectangle';
  const card = document.createElement('div');
  card.className = `logo-card logo-card--${String(shape).replace(/_/g, '-')}`;

  if (logoName) {
    tryImageSrc('logos', logoName,
      img => { img.alt = logoName; card.appendChild(img); },
      () => {
        const fb = document.createElement('div');
        fb.className = 'logo-fallback';
        fb.textContent = fund || company;
        card.appendChild(fb);
      }
    );
  } else {
    const fb = document.createElement('div');
    fb.className = 'logo-fallback';
    fb.textContent = '—';
    card.appendChild(fb);
  }
  wrap.appendChild(card);
  item.appendChild(wrap);

  const prim = document.createElement('div');
  prim.className = 'entry-primary';
  prim.textContent = fund;
  item.appendChild(prim);

  const sec = document.createElement('div');
  sec.className = 'entry-secondary';
  sec.textContent = company && company !== fund ? company : '';
  item.appendChild(sec);
}

function htmlToElement(html) {
  const tmp = document.createElement('div');
  tmp.innerHTML = html.trim();
  return tmp.firstElementChild ?? tmp;
}

function makePhotoPlaceholder() {
  const div = document.createElement('div');
  div.className = 'nameplate-photo-placeholder';
  return div;
}

function makeNameFallback(text, className) {
  const div = document.createElement('div');
  div.className = className;
  div.textContent = text;
  return div;
}

function makeWinnerCardText(text) {
  const div = document.createElement('div');
  div.className = 'winner-card-text';
  div.textContent = text ?? '';
  return div;
}

function makeFlankingStat(field, raw) {
  const val   = raw[field.key];
  const label = field.label ?? field.key;
  let display = val != null ? String(val) : '—';
  if (field.format === 'percent' && val != null) display = `${val}%`;

  const div = document.createElement('div');
  div.className = 'flanking-stat';
  div.innerHTML = `
    <div class="flanking-stat-label">${esc(label)}</div>
    <div class="flanking-stat-value">${esc(display)}</div>`;
  return div;
}

function makeSponsorBadge(sponsorName, label) {
  const pos = themeConfig?.sponsor_badge_position ?? 'none';
  if (pos === 'none') return null;
  const div = document.createElement('div');
  div.className = `sponsor-badge sponsor-pos-${String(pos).replace(/_/g, '-')}`;
  div.innerHTML = `<span class="sponsor-badge-label">${esc(label)}</span>`;
  tryImageSrc('sponsor_logos', sponsorName,
    img => { img.style.maxHeight = '48px'; div.appendChild(img); },
    ()  => {
      const span = document.createElement('span');
      span.className = 'sponsor-badge-name';
      span.textContent = sponsorName;
      div.appendChild(span);
    }
  );
  return div;
}

// ── Asset URL helpers ─────────────────────────────────────────────────────

function snakeName(name) {
  if (!name) return '';
  return name.trim().toLowerCase()
    .replace(/[\s\-\/\\.,'"``]+/g, '_')
    .replace(/[^a-z0-9_]+/g, '')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
}

const IMAGE_EXTS = ['.png', '.jpg', '.jpeg', '.svg', '.webp'];

function tryImageSrc(dir, name, onSuccess, onFail) {
  const base = `/assets/${dir}/${snakeName(name)}`;
  let i = 0;
  function attempt() {
    if (i >= IMAGE_EXTS.length) { onFail?.(); return; }
    const img = new Image();
    img.onload  = () => onSuccess(img);
    img.onerror = () => { i++; attempt(); };
    img.src = base + IMAGE_EXTS[i];
  }
  attempt();
}

function esc(str) {
  if (str == null) return '';
  return String(str)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// ── Go ────────────────────────────────────────────────────────────────────

boot();
