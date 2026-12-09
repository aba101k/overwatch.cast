/**
 * Overwatch AI: the Overwatch agent on A1Ai, reached with an A1A ID sign-in.
 *
 * Sign-in reuses A1Ai's own A1A ID flow, so Overwatch needs no server and holds
 * no secret. The popup goes to A1Ai, A1Ai sends the person to aba1.art, and the
 * callback page posts an A1Ai session token back to this window. That only
 * works once A1Ai lists this site's origin in APP_ORIGINS (for the token) and
 * CORS_ORIGINS (for the questions). See README.md.
 */
import { A1AI_BASE_URL } from './config.js';
import { createSseParser } from './sse.js';

const TOKEN_KEY = 'overwatch.a1ai.token';
const AGENT = 'overwatch';
const BASE = A1AI_BASE_URL.replace(/\/$/, '');
const SERVER_ORIGIN = new URL(BASE).origin;

const UNREACHABLE =
  "Couldn't reach Overwatch AI. Check your connection. If you are online, A1Ai may not yet accept requests from this site.";

export class AiError extends Error {
  constructor(message, code = 'error') {
    super(message);
    this.code = code;
  }
}

export function getToken() {
  try {
    return localStorage.getItem(TOKEN_KEY);
  } catch {
    return null;
  }
}

function setToken(token) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* private mode: the session lasts as long as the page */
  }
}

export function signOut() {
  setToken(null);
}

/**
 * After a redirect sign-in (used when the popup was blocked), A1Ai sends the
 * person back with the token in the URL fragment. Keep it and clean the URL so
 * the token is not left in history or copied into a shared link.
 */
export function takeTokenFromUrl() {
  const m = /(?:^#|&)a1ai_token=([^&]+)/.exec(location.hash);
  if (!m) return false;
  setToken(decodeURIComponent(m[1]));
  history.replaceState(null, '', location.pathname + location.search);
  return true;
}

/**
 * Sign in with A1A ID. Call this straight from a click handler: browsers block
 * popups opened after an await. Resolves with the A1Ai user.
 */
export function signIn() {
  const w = 480;
  const h = 660;
  const left = window.screenX + Math.max(0, (window.outerWidth - w) / 2);
  const top = window.screenY + Math.max(0, (window.outerHeight - h) / 2);
  const popup = window.open(
    `${BASE}/v1/auth/a1a-id/start?mode=popup&redirect=1`,
    'a1a-id',
    `width=${w},height=${h},left=${Math.round(left)},top=${Math.round(top)},resizable=yes,scrollbars=yes`,
  );

  if (!popup) {
    // Popup blocked: sign in in this tab instead and come back here.
    const returnTo = location.origin + location.pathname + location.search;
    location.assign(`${BASE}/v1/auth/a1a-id/start?mode=redirect&redirect=1&return_to=${encodeURIComponent(returnTo)}`);
    return new Promise(() => {});
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn) => {
      if (settled) return;
      settled = true;
      window.removeEventListener('message', onMessage);
      clearInterval(closedTimer);
      fn();
    };
    const onMessage = (ev) => {
      // This message carries a session token: trust only A1Ai's origin.
      if (ev.origin !== SERVER_ORIGIN) return;
      const d = ev.data;
      if (d?.source !== 'a1ai-sso') return;
      if (d.ok && d.token) {
        setToken(d.token);
        finish(() => resolve(d.user ?? null));
      } else {
        finish(() => reject(new AiError(d?.error ?? 'A1A ID sign-in failed.', 'sso_failed')));
      }
    };
    window.addEventListener('message', onMessage);
    const closedTimer = setInterval(() => {
      if (popup.closed) finish(() => reject(new AiError('The sign-in window was closed before sign-in finished.', 'sso_cancelled')));
    }, 600);
  });
}

async function request(path, init = {}) {
  const token = getToken();
  const headers = { ...(init.headers ?? {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  try {
    return await fetch(`${BASE}${path}`, { ...init, headers });
  } catch (err) {
    if (err.name === 'AbortError') throw err;
    throw new AiError(UNREACHABLE, 'unreachable');
  }
}

/** The signed-in A1Ai user, or null. Clears a token A1Ai no longer accepts. */
export async function currentUser() {
  if (!getToken()) return null;
  const res = await request('/v1/auth/me');
  if (res.status === 401) {
    signOut();
    return null;
  }
  if (!res.ok) throw new AiError(`A1Ai answered ${res.status} when checking your sign-in.`, 'upstream_error');
  return (await res.json()).user ?? null;
}

/**
 * Ask the Overwatch agent. Streams the answer through the callbacks and
 * resolves when it is complete.
 */
export async function ask({ messages, signal, onText, onTool }) {
  const res = await request('/v1/chat/stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ agent: AGENT, messages }),
    signal,
  });
  if (res.status === 401) {
    signOut();
    throw new AiError('Your A1A ID session has ended. Sign in again to keep asking.', 'signed_out');
  }
  if (!res.ok || !res.body) {
    const body = await res.json().catch(() => ({}));
    const message = [body?.error?.message ?? `A1Ai answered ${res.status}.`, body?.error?.hint].filter(Boolean).join(' ');
    throw new AiError(message, body?.error?.code ?? 'upstream_error');
  }

  let streamError = null;
  const parser = createSseParser((ev) => {
    if (ev.type === 'text') onText?.(ev.delta ?? '');
    else if (ev.type === 'tool_call') onTool?.(ev.name);
    else if (ev.type === 'error') streamError = new AiError(ev.message ?? 'The answer stopped with an error.', ev.code);
  });

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (parser.push(decoder.decode(value, { stream: true }))) break;
    }
  } finally {
    reader.cancel().catch(() => {});
  }
  if (streamError) throw streamError;
}
