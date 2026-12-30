import assert from 'node:assert/strict';
import test from 'node:test';
import http from 'node:http';
import { mkdtemp, mkdir, writeFile, symlink, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createSkyExaApp } from '../server/sky-exa-server.mjs';

async function fixture(options, fn) {
  const base = await mkdtemp(join(tmpdir(), 'sky-open-'));
  const root = join(base, 'public');
  await mkdir(join(root, 'demos', '.hidden'), { recursive: true });
  await mkdir(join(root, '.git'), { recursive: true });
  await mkdir(join(root, 'usage'), { recursive: true });
  await writeFile(join(root, 'index.html'), 'public page');
  await writeFile(join(root, '.env'), 'dummy');
  await writeFile(join(root, '.git', 'config'), 'dummy');
  await writeFile(join(root, 'demos', '.hidden', 'file.txt'), 'dummy');
  await writeFile(join(root, 'demos', '.secret'), 'dummy');
  await writeFile(join(root, 'usage', 'private.txt'), 'dummy');
  await writeFile(join(base, 'outside.txt'), 'dummy');
  await symlink(join(root, '.env'), join(root, 'hidden-link.txt'));
  await symlink(join(base, 'outside.txt'), join(root, 'outside-link.txt'));
  const app = createSkyExaApp({
    root,
    stateDir: join(root, 'usage'),
    keyFn: () => 'test-key',
    trustProxy: options.trustProxy ?? 0,
    fetchImpl: async () => ({
      ok: true,
      json: async () => ({ decisions: { answers: { verdict: { choice: 'supported' } } }, results: [] }),
    }),
  });
  const server = http.createServer((req, res) => {
    app.handler(req, res).catch(() => { res.writeHead(500); res.end(); });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const request = (path, method = 'GET', headers = {}, body) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: server.address().port, path, method, headers }, res => {
      let data = '';
      res.on('data', chunk => { data += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, data }));
    });
    req.on('error', reject);
    req.end(body);
  });
  try {
    await fn(request);
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await rm(base, { recursive: true, force: true });
  }
}

test('static server blocks dotfiles, encoded hidden paths, and private symlinks', async () => {
  await fixture({}, async request => {
    assert.equal((await request('/')).status, 200);
    assert.equal((await request('/index.html', 'HEAD')).status, 200);
    const blocked = [
      '/.env', '/.git/config', '/demos/.hidden/file.txt', '/demos/.secret',
      '/%2eenv', '/demos/%2Ehidden/file.txt', '/%2egit/api/status',
      '/demos/../.env', '/hidden-link.txt', '/outside-link.txt',
      '/usage/private.txt', '/demos%5c.secret', '/%00', '/%ZZ',
    ];
    for (const path of blocked) {
      for (const method of ['GET', 'HEAD']) {
        const res = await request(path, method);
        assert.ok([400, 403, 404].includes(res.status), path + ' returned ' + res.status);
        assert.ok(!res.data.includes('dummy'));
      }
    }
  });
});

function claim(request, i, forwarded) {
  return request('/api/claim', 'POST', {
    'Content-Type': 'application/json',
    'X-Forwarded-For': forwarded,
  }, JSON.stringify({ claim: 'The sky is blue because of scattering, claim ' + i }));
}

test('forwarded addresses are ignored unless proxy trust is enabled', async () => {
  await fixture({ trustProxy: 0 }, async request => {
    for (let i = 0; i < 8; i++) {
      assert.equal((await claim(request, i, '198.51.100.' + (i + 1))).status, 200);
    }
    assert.equal((await claim(request, 8, '198.51.100.99')).status, 429);
  });
});

test('trusted proxies use the address appended by the trusted proxy', async () => {
  await fixture({ trustProxy: 1 }, async request => {
    for (let i = 0; i < 8; i++) {
      assert.equal((await claim(request, i, '198.51.100.' + (i + 1) + ', 203.0.113.10')).status, 200);
    }
    assert.equal((await claim(request, 8, '198.51.100.99, 203.0.113.10')).status, 429);
    assert.equal((await claim(request, 9, '198.51.100.99, 203.0.113.11')).status, 200);
  });
});
