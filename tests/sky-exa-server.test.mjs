import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:http';
import { createSkyExaApp, COST_USD, DAILY_CAP_USD } from '../server/sky-exa-server.mjs';

function listen(app) {
  const server = createServer((req, res) => {
    app.handler(req, res).catch(() => {
      res.writeHead(500);
      res.end('error');
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, url: `http://127.0.0.1:${port}` });
    });
  });
}

async function withApp(opts, fn) {
  const stateDir = opts.stateDir || await mkdtemp(join(tmpdir(), 'sky-exa-'));
  const calls = [];
  const fetchImpl = opts.fetchImpl || (async (url, init) => {
    calls.push({ url: String(url), body: init && init.body ? JSON.parse(init.body) : null });
    if (String(url).includes('open-meteo.com')) {
      return { ok: true, json: async () => ({ results: [{ latitude: 28.6, longitude: 77.2, name: 'Delhi' }] }) };
    }
    const body = JSON.parse(init.body);
    if (body.type === 'deep') {
      return {
        ok: true,
        json: async () => ({
          output: {
            content: { place: 'Delhi', summary: 'Sources reported a grey haze over Delhi.', sky_color: 'grey', cause: 'pollution haze' },
            grounding: [{ citations: [{ title: 'Example', url: 'https://example.com/delhi' }], confidence: 'medium' }],
          },
        }),
      };
    }
    return {
      ok: true,
      json: async () => ({
        decisions: { answers: { verdict: { choice: 'supported', confidence: 0.81 } } },
        results: [{ title: 'Example', url: 'https://example.com/claim' }],
      }),
    };
  });
  const app = createSkyExaApp({
    stateDir,
    fetchImpl,
    keyFn: opts.keyFn || (() => 'test-key'),
    now: opts.now,
    root: opts.root,
  });
  const { server, url } = await listen(app);
  try {
    await fn({ url, calls, stateDir, app });
  } finally {
    server.close();
  }
}

test('status stays off without a key, and a sky lookup falls back', async () => {
  await withApp({ keyFn: () => '' }, async ({ url, calls }) => {
    const status = await fetch(url + '/demos/api/status.json').then((r) => r.json());
    assert.equal(status.live, false);
    const res = await fetch(url + '/demos/api/sky', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ place: 'Delhi', date: '2020-03-30' }),
    });
    const body = await res.json();
    assert.equal(res.status, 503);
    assert.equal(body.fallback, true);
    assert.equal(calls.length, 0);
  });
});

test('a live sky lookup uses the fixed Exa shape and then serves the cache', async () => {
  await withApp({}, async ({ url, calls }) => {
    const first = await fetch(url + '/api/sky', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ place: 'Delhi', date: '2020-03-30' }),
    });
    const payload = await first.json();
    assert.equal(first.status, 200);
    assert.equal(payload.content.summary, 'Sources reported a grey haze over Delhi.');
    assert.equal(payload.lat, 28.6);
    const exa = calls.find((call) => call.url.includes('api.exa.ai'));
    assert.equal(exa.body.type, 'deep');
    assert.equal(exa.body.numResults, 8);
    assert.equal(exa.body.moderation, true);
    assert.match(exa.body.query, /Delhi/);
    assert.equal(exa.body.outputSchema.required[0], 'summary');

    const second = await fetch(url + '/api/sky', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ place: 'Delhi', date: '2020-03-30' }),
    });
    assert.equal(second.status, 200);
    assert.equal(calls.filter((call) => call.url.includes('api.exa.ai')).length, 1);
  });
});

test('claim checks use Decisions and reject an open proxy body', async () => {
  await withApp({}, async ({ url, calls }) => {
    const bad = await fetch(url + '/api/claim', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ claim: 'The sky is blue because air scatters blue light.', query: 'secret', type: 'deep' }),
    });
    assert.equal(bad.status, 400);

    const ok = await fetch(url + '/api/claim', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ claim: 'The sky is blue because air scatters blue light.' }),
    });
    const payload = await ok.json();
    assert.equal(ok.status, 200);
    assert.equal(payload.verdict, 'supported');
    const exa = calls.find((call) => call.url.includes('api.exa.ai'));
    assert.equal(exa.body.type, 'auto');
    assert.equal(exa.body.decisions.questions.verdict.type, 'choice');
    assert.equal(exa.body.query, 'The sky is blue because air scatters blue light.');
  });
});

test('student moderation, length limits, and bad dates never call Exa', async () => {
  await withApp({}, async ({ url, calls }) => {
    const porn = await fetch(url + '/api/sky', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ place: 'porn city', date: '2020-03-30' }),
    });
    assert.equal(porn.status, 400);

    const long = await fetch(url + '/api/claim', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ claim: 'x'.repeat(300) }),
    });
    assert.equal(long.status, 400);

    const date = await fetch(url + '/api/sky', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ place: 'Delhi', date: 'March 30' }),
    });
    assert.equal(date.status, 400);
    assert.equal(calls.length, 0);
  });
});

test('the daily dollar cap survives a restart and stops further Exa calls', async () => {
  const stateDir = await mkdtemp(join(tmpdir(), 'sky-exa-cap-'));
  await withApp({ stateDir }, async ({ url }) => {
    const res = await fetch(url + '/api/sky', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ place: 'Delhi', date: '2020-03-30' }),
    });
    assert.equal(res.status, 200);
  });

  const saved = JSON.parse(await readFile(join(stateDir, 'state.json'), 'utf8'));
  saved.spentUsd = DAILY_CAP_USD;
  const { writeFile } = await import('node:fs/promises');
  await writeFile(join(stateDir, 'state.json'), JSON.stringify(saved));

  await withApp({ stateDir }, async ({ url, calls }) => {
    const status = await fetch(url + '/api/status').then((r) => r.json());
    assert.equal(status.live, false);
    const res = await fetch(url + '/api/sky', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ place: 'Jaipur', date: '2020-03-30' }),
    });
    const body = await res.json();
    assert.equal(res.status, 429);
    assert.equal(body.fallback, true);
    assert.equal(calls.filter((call) => call.url.includes('api.exa.ai')).length, 0);
    assert.equal(COST_USD.sky, 0.012);
  });
});

test('one visitor cannot spend the whole hour of lookups', async () => {
  await withApp({}, async ({ url }) => {
    let last = 200;
    for (let i = 0; i < 9; i += 1) {
      const res = await fetch(url + '/api/claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ claim: 'Claim number ' + i + ' about blue sky scattering.' }),
      });
      last = res.status;
    }
    assert.equal(last, 429);
  });
});

test('an Exa failure returns a saved-results fallback', async () => {
  await withApp({
    fetchImpl: async (url) => {
      if (String(url).includes('open-meteo.com')) return { ok: true, json: async () => ({ results: [] }) };
      return { ok: false, json: async () => ({}) };
    },
  }, async ({ url }) => {
    const res = await fetch(url + '/api/sky', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ place: 'Delhi', date: '2020-03-30' }),
    });
    const body = await res.json();
    assert.equal(res.status, 502);
    assert.equal(body.fallback, true);
  });
});
