#!/usr/bin/env node
// Sky explorer API and static host.
// The Exa key stays in EXA_API_KEY. It is never written to disk or sent to the browser.

import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, rename, stat } from 'node:fs/promises';
import { createReadStream, existsSync } from 'node:fs';
import { realpath } from 'node:fs/promises';
import { isIP } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const DAILY_CAP_USD = 1;
export const COST_USD = { sky: 0.012, claim: 0.007 };
export const LIMITS = {
  place: 80,
  claim: 240,
  body: 2048,
  visitorHour: 8,
  visitorDay: 20,
};

const SKY_SCHEMA = {
  type: 'object',
  properties: {
    place: { type: 'string' },
    date: { type: 'string' },
    local_time: { type: ['string', 'null'] },
    sky_color: { type: ['string', 'null'] },
    cause: { type: ['string', 'null'] },
    aerosol_optical_depth: { type: ['string', 'null'] },
    pm25_ug_m3: { type: ['string', 'null'] },
    visibility: { type: ['string', 'null'] },
    summary: { type: 'string' },
  },
  required: ['summary'],
};

const BLOCKED = [
  /\b(porn|porno|xxx|nude|nudes|naked|sex|sexual|sexy|rape|raped|incest|pedo|pedophile|lolita)\b/i,
  /\b(suicide|self[- ]harm|kill myself|cut myself)\b/i,
  /\b(murder|behead|terroris[mt]|school shooting|mass shooting)\b/i,
  /\b(bomb|explosive|ied|how to make a gun|ghost gun)\b/i,
  /\b(cocaine|heroin|meth|fentanyl|lsd)\b/i,
  /\b(nazi|kkk|white power)\b/i,
  /\b(child porn|csam|onlyfans)\b/i,
];

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.hdr': 'application/octet-stream',
};

// Additional browser origins for a frontend hosted separately from this server.
const ALLOWED_ORIGINS = String(process.env.ALLOWED_ORIGINS || '')
  .split(',').map((value) => value.trim()).filter(Boolean);

function utcDay(now = Date.now()) {
  return new Date(now).toISOString().slice(0, 10);
}

function cleanText(value, max) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max + 1);
}

export function moderate(text) {
  const value = String(text || '');
  if (!value) return 'Enter a place, a date, or a claim.';
  if (/https?:|www\.|<|>|\{|\}|`/.test(value)) return 'Use plain words only.';
  if (BLOCKED.some((rule) => rule.test(value))) return 'That request is not allowed on this student page.';
  return '';
}

export function validPlace(place) {
  if (place.length < 2 || place.length > LIMITS.place) return false;
  return /^[\p{L}\p{M}0-9 .,'’\-]+$/u.test(place);
}

export function validDate(date) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
  const [y, m, d] = date.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return false;
  if (y < 1800) return false;
  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  return date <= tomorrow;
}

export function validClaim(claim) {
  return claim.length >= 8 && claim.length <= LIMITS.claim;
}

// A client can put anything at the start of X-Forwarded-For.
// By default, use only the address of the direct connection.
// TRUST_PROXY=N means exactly N trusted reverse proxies append to that header;
// count N entries from the right and ignore everything before that.
function parseTrustProxy(value) {
  if (value === undefined || value === '' || value === '0' || value === 'false') return 0;
  if (/^[1-9]\d*$/.test(String(value))) {
    const hops = Number(value);
    if (hops <= 10) return hops;
  }
  throw new Error('TRUST_PROXY must be a whole number from 0 to 10.');
}

function visitorId(req, trustProxy) {
  let ip = req.socket.remoteAddress || 'unknown';
  const hops = trustProxy === true ? 1 : Number(trustProxy || 0);
  if (hops > 0) {
    const header = req.headers['x-forwarded-for'];
    if (typeof header === 'string') {
      const chain = header.split(',').map((value) => value.trim());
      const candidate = chain[chain.length - hops];
      if (candidate && isIP(candidate)) ip = candidate;
    }
  }
  return createHash('sha256').update(ip).digest('hex').slice(0, 24);
}

function corsOrigin(origin) {
  if (!origin) return '';
  if (ALLOWED_ORIGINS.includes(origin)) return origin;
  try {
    const url = new URL(origin);
    if (url.hostname === 'localhost' || url.hostname === '127.0.0.1') return origin;
  } catch {}
  return '';
}

async function readJson(file, fallback) {
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch {
    return fallback;
  }
}

async function writeJson(file, data) {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  await writeFile(tmp, JSON.stringify(data));
  await rename(tmp, file);
}

export function createSkyExaApp(options = {}) {
  const root = options.root || ROOT;
  const stateDir = options.stateDir || process.env.SKY_EXA_STATE_DIR || path.join(root, '.sky-exa-state');
  const fetchImpl = options.fetchImpl || fetch;
  const nowFn = options.now || (() => Date.now());
  const keyFn = options.keyFn || (() => process.env.EXA_API_KEY || '');
  const trustProxy = options.trustProxy ?? parseTrustProxy(process.env.TRUST_PROXY);
  const stateFile = path.join(stateDir, 'state.json');

  let chain = Promise.resolve();
  const locked = (fn) => {
    const run = chain.then(fn, fn);
    chain = run.then(() => {}, () => {});
    return run;
  };

  async function loadState() {
    const state = await readJson(stateFile, null) || await readJson(path.join('/tmp', 'sky-exa-state', 'state.json'), null);
    const day = utcDay(nowFn());
    if (!state || state.day !== day) {
      return { day, spentUsd: 0, cache: {}, visitors: {} };
    }
    state.cache ||= {};
    state.visitors ||= {};
    state.spentUsd = Number(state.spentUsd) || 0;
    return state;
  }

  async function saveState(state) {
    try {
      await writeJson(stateFile, state);
    } catch {
      const fallback = path.join('/tmp', 'sky-exa-state', 'state.json');
      await writeJson(fallback, state);
    }
  }

  function liveReady(state) {
    return Boolean(keyFn()) && state.spentUsd + 0.0001 < DAILY_CAP_USD;
  }

  function pruneVisitors(state, now) {
    for (const [id, row] of Object.entries(state.visitors)) {
      row.hour = (row.hour || []).filter((t) => now - t < 3600000);
      if (!row.hour.length && !(row.dayCount > 0)) delete state.visitors[id];
    }
  }

  function visitorAllowed(state, id, now) {
    pruneVisitors(state, now);
    const row = state.visitors[id] || { hour: [], dayCount: 0 };
    if (row.hour.length >= LIMITS.visitorHour || row.dayCount >= LIMITS.visitorDay) return false;
    row.hour.push(now);
    row.dayCount += 1;
    state.visitors[id] = row;
    return true;
  }

  async function exaSearch(body) {
    const key = keyFn();
    const res = await fetchImpl('https://api.exa.ai/search', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + key,
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error('exa');
    return res.json();
  }

  async function geocode(place, date) {
    try {
      const url = 'https://geocoding-api.open-meteo.com/v1/search?' + new URLSearchParams({ name: place, count: '1' });
      const res = await fetchImpl(url);
      if (!res.ok) return {};
      const data = await res.json();
      const hit = (data.results || [])[0];
      if (!hit) return {};
      return { lat: hit.latitude, lon: hit.longitude, tz: 0, name: hit.name };
    } catch {
      return {};
    }
  }

  function skyRequest(place, date) {
    return {
      query: `What was the sky like in ${place} on ${date}? Report sky color, cause, aerosol optical depth, PM2.5, visibility, and time of day only if a source states them. Do not invent measurements.`,
      type: 'deep',
      numResults: 8,
      contents: { highlights: true },
      outputSchema: SKY_SCHEMA,
      moderation: true,
    };
  }

  function claimRequest(claim) {
    return {
      query: claim,
      type: 'auto',
      numResults: 8,
      contents: { highlights: true },
      moderation: true,
      decisions: {
        decision_prompt: 'Judge whether the retrieved sources support this claim: ' + claim,
        questions: {
          verdict: {
            type: 'choice',
            instructions: 'Do the retrieved sources support the claim?',
            criteria: {
              supported: 'The sources support the claim',
              mixed: 'Sources disagree or support only part of the claim',
              not_supported: 'The sources contradict the claim or do not support it',
            },
          },
        },
      },
    };
  }

  async function reserve(kind, visitor) {
    return locked(async () => {
      const state = await loadState();
      const now = nowFn();
      if (!keyFn()) return { ok: false, code: 503, error: 'Live lookup is unavailable. Saved skies are still here.', fallback: true };
      const cost = COST_USD[kind];
      if (state.spentUsd + cost > DAILY_CAP_USD + 1e-9) {
        return { ok: false, code: 429, error: 'Live lookup has reached today’s limit. Saved skies are still here.', fallback: true };
      }
      if (!visitorAllowed(state, visitor, now)) {
        await saveState(state);
        return { ok: false, code: 429, error: 'Please wait before another live lookup. Saved skies are still here.', fallback: true };
      }
      state.spentUsd = Math.round((state.spentUsd + cost) * 1000) / 1000;
      await saveState(state);
      return { ok: true, cost };
    });
  }

  async function cached(key) {
    const state = await loadState();
    const hit = state.cache[key];
    if (!hit) return null;
    if (nowFn() - hit.at > hit.ttl) return null;
    return hit.value;
  }

  async function storeCache(key, value, ttl) {
    await locked(async () => {
      const state = await loadState();
      state.cache[key] = { at: nowFn(), ttl, value };
      await saveState(state);
    });
  }

  async function handleSky(body, visitor) {
    const keys = Object.keys(body || {});
    if (keys.some((k) => k !== 'place' && k !== 'date')) {
      return { code: 400, payload: { error: 'Send only a place and a date.', fallback: true } };
    }
    const place = cleanText(body.place, LIMITS.place);
    const date = cleanText(body.date, 10);
    if (!validPlace(place) || !validDate(date)) {
      return { code: 400, payload: { error: 'Enter a place and a date, like Delhi, 2020-03-30.', fallback: true } };
    }
    const blocked = moderate(place);
    if (blocked) return { code: 400, payload: { error: blocked, fallback: true } };

    const cacheKey = 'sky:' + place.toLowerCase() + ':' + date;
    const hit = await cached(cacheKey);
    if (hit) return { code: 200, payload: hit };

    const reserved = await reserve('sky', visitor);
    if (!reserved.ok) return { code: reserved.code, payload: { error: reserved.error, fallback: true } };

    try {
      const geo = await geocode(place, date);
      const data = await exaSearch(skyRequest(place, date));
      const out = data.output || {};
      const payload = {
        query: place + ', ' + date,
        date,
        lat: geo.lat ?? null,
        lon: geo.lon ?? null,
        tz: geo.tz ?? 0,
        content: out.content || {},
        grounding: out.grounding || [],
        note: 'Live Exa Deep Search result.',
      };
      await storeCache(cacheKey, payload, 7 * 86400000);
      return { code: 200, payload };
    } catch {
      return { code: 502, payload: { error: 'The live lookup did not finish. Saved skies are still here.', fallback: true } };
    }
  }

  async function handleClaim(body, visitor) {
    const keys = Object.keys(body || {});
    if (keys.some((k) => k !== 'claim')) {
      return { code: 400, payload: { error: 'Send only a claim.', fallback: true } };
    }
    const claim = cleanText(body.claim, LIMITS.claim);
    if (!validClaim(claim)) {
      return { code: 400, payload: { error: 'Enter a short claim to check.', fallback: true } };
    }
    const blocked = moderate(claim);
    if (blocked) return { code: 400, payload: { error: blocked, fallback: true } };

    const cacheKey = 'claim:' + claim.toLowerCase();
    const hit = await cached(cacheKey);
    if (hit) return { code: 200, payload: hit };

    const reserved = await reserve('claim', visitor);
    if (!reserved.ok) return { code: reserved.code, payload: { error: reserved.error, fallback: true } };

    try {
      const data = await exaSearch(claimRequest(claim));
      const ans = (((data.decisions || {}).answers || {}).verdict) || {};
      const payload = {
        claim,
        verdict: ans.choice || '',
        confidence: ans.confidence ?? null,
        sources: (data.results || []).slice(0, 5).map((row) => ({ title: row.title, url: row.url })),
      };
      await storeCache(cacheKey, payload, 86400000);
      return { code: 200, payload };
    } catch {
      return { code: 502, payload: { error: 'The claim check did not finish. Saved claims are still here.', fallback: true } };
    }
  }

  function apiName(urlPath) {
    const clean = urlPath.split('?')[0].replace(/\/+$/, '');
    const match = clean.match(/\/api\/(status(?:\.json)?|sky|claim)$/);
    return match ? match[1].replace(/\.json$/, '') : '';
  }

  async function readBody(req) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > LIMITS.body) {
        const err = new Error('too-large');
        err.code = 413;
        throw err;
      }
      chunks.push(chunk);
    }
    if (!chunks.length) return {};
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  }

  function send(res, code, payload, origin) {
    const raw = JSON.stringify(payload);
    const headers = {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(raw),
      'Cache-Control': 'no-store',
    };
    const allow = corsOrigin(origin);
    if (allow) {
      headers['Access-Control-Allow-Origin'] = allow;
      headers['Vary'] = 'Origin';
      headers['Access-Control-Allow-Headers'] = 'Content-Type';
      headers['Access-Control-Allow-Methods'] = 'GET,POST,OPTIONS';
    }
    res.writeHead(code, headers);
    res.end(raw);
  }

  function deniedPath(relative) {
    const parts = relative.split(/[/\\]+/);
    if (parts.some((part) => part.startsWith('.'))) return true;
    return ['server', 'tests', 'node_modules'].includes(parts[0]);
  }

  function inside(base, file) {
    const relative = path.relative(base, file);
    return relative === '' || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative));
  }

  async function serveStatic(req, res, urlPath) {
    const notFound = () => {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
    };
    let rel;
    try {
      rel = decodeURIComponent(urlPath.split('?')[0]);
    } catch {
      res.writeHead(400);
      res.end('Bad request');
      return;
    }
    if (rel.includes('\0') || rel.includes('\\')) {
      res.writeHead(400);
      res.end('Bad request');
      return;
    }
    if (!rel.startsWith('/')) return notFound();
    // Check the decoded request before normalizing, so hidden segments cannot be hidden by traversal.
    if (rel.split('/').some((part) => part.startsWith('.'))) return notFound();
    if (rel.endsWith('/')) rel += 'index.html';
    const file = path.resolve(root, '.' + rel);
    if (!inside(root, file)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    if (deniedPath(path.relative(root, file)) || inside(path.resolve(stateDir), file)) return notFound();
    try {
      const actualRoot = await realpath(root);
      const actualFile = await realpath(file);
      if (!inside(actualRoot, actualFile)) return notFound();
      if (deniedPath(path.relative(actualRoot, actualFile))) return notFound();
      const actualState = await realpath(stateDir).catch(() => path.resolve(stateDir));
      if (inside(actualState, actualFile)) return notFound();
      const info = await stat(actualFile);
      if (!info.isFile()) throw new Error('not-file');
      const ext = path.extname(actualFile).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'X-Content-Type-Options': 'nosniff',
      });
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      const stream = createReadStream(actualFile);
      stream.on('error', () => res.destroy());
      stream.pipe(res);
    } catch {
      notFound();
    }
  }

  async function handler(req, res) {
    const origin = req.headers.origin || '';
    const urlPath = req.url || '/';
    let decodedPath;
    try {
      decodedPath = decodeURIComponent(urlPath.split('?')[0]);
    } catch {
      res.writeHead(400);
      res.end('Bad request');
      return;
    }
    if (decodedPath.split(/[/\\]+/).some((part) => part.startsWith('.'))) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    const name = apiName(urlPath);

    if (req.method === 'OPTIONS' && name) {
      send(res, 204, {}, origin);
      return;
    }

    if (name === 'status' && req.method === 'GET') {
      const state = await loadState();
      send(res, 200, {
        live: liveReady(state),
        saved: true,
      }, origin);
      return;
    }

    if ((name === 'sky' || name === 'claim') && req.method === 'POST') {
      let body;
      try {
        body = await readBody(req);
      } catch (err) {
        send(res, err.code === 413 ? 413 : 400, { error: 'Could not read that request.', fallback: true }, origin);
        return;
      }
      const visitor = visitorId(req, trustProxy);
      const result = name === 'sky' ? await handleSky(body, visitor) : await handleClaim(body, visitor);
      send(res, result.code, result.payload, origin);
      return;
    }

    if (name) {
      send(res, 405, { error: 'Unknown request.', fallback: true }, origin);
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405);
      res.end('Method not allowed');
      return;
    }
    await serveStatic(req, res, urlPath);
  }

  return {
    handler,
    stateFile,
    loadState,
  };
}

export function startSkyExaServer(options = {}) {
  const app = createSkyExaApp(options);
  const port = Number(options.port || process.env.PORT || 8080);
  const host = options.host || '0.0.0.0';
  const server = createServer((req, res) => {
    app.handler(req, res).catch(() => {
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'The lookup did not finish.', fallback: true }));
      }
    });
  });
  server.listen(port, host);
  return server;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  if (!existsSync(path.join(ROOT, 'demos/08-sky.html'))) {
    console.error('Sky lesson is missing.');
    process.exit(1);
  }
  startSkyExaServer();
}
