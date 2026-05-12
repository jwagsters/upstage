// Shared constants and tiny helpers used by both control.js and live.js.

export const CHANNEL_NAME = 'upstage';

export const MSG = {
  PING: 'PING',
  PONG: 'PONG',
  HELLO: 'HELLO',
  SHOW_STATE: 'SHOW_STATE',
  PLAY_EFFECTS: 'PLAY_EFFECTS',
  STOP_EFFECTS: 'STOP_EFFECTS',
  CROSSFADE_BG: 'CROSSFADE_BG',
  EFFECTS_ENDED: 'EFFECTS_ENDED',
  STING_NEXT: 'STING_NEXT',
  STING_DONE: 'STING_DONE',
  BLACKOUT_TOGGLE: 'BLACKOUT_TOGGLE',
  SYNC_REQUEST: 'SYNC_REQUEST',
  SYNC_RESPONSE: 'SYNC_RESPONSE',
  /** Real live tab → control: layout pixel size (innerWidth × innerHeight). */
  LIVE_VIEWPORT: 'LIVE_VIEWPORT',
};

export function openChannel() {
  return new BroadcastChannel(CHANNEL_NAME);
}

export function now() {
  return performance.now();
}

// ── Template engine ───────────────────────────────────────────────────────
// Templates use {{key}} substitution. fieldMap maps template keys → payload
// keys (from theme.json), allowing templates to use friendly names while the
// underlying keys come from the xlsx column names.

const _templateCache = {};

export async function fetchTemplate(themeName, type) {
  const key = `${themeName}/${type}`;
  if (_templateCache[key] == null) {
    try {
      const r = await fetch(`/themes/${themeName}/templates/${type}.html`);
      _templateCache[key] = r.ok ? await r.text() : '';
    } catch {
      _templateCache[key] = '';
    }
  }
  return _templateCache[key];
}

export function applyTemplate(html, context, fieldMap = {}) {
  return html.replace(/\{\{(\w+)\}\}/g, (_, key) => {
    const mappedKey = fieldMap[key] ?? key;
    const val = resolveDotPath(context, mappedKey) ?? resolveDotPath(context, key);
    return val != null ? String(val) : '';
  });
}

function resolveDotPath(obj, path) {
  if (!path) return undefined;
  // Support simple keys and dot-notation (e.g. "raw.winner_return")
  return path.split('.').reduce((o, k) => (o != null ? o[k] : undefined), obj);
}

export function fillElement(el, context, fieldMap = {}) {
  // In-place substitute {{key}} in all text nodes within el
  for (const node of el.querySelectorAll('[data-field]')) {
    const key = node.dataset.field;
    const mappedKey = fieldMap[key] ?? key;
    const val = resolveDotPath(context, mappedKey) ?? resolveDotPath(context, key);
    node.textContent = val != null ? String(val) : '';
  }
}
