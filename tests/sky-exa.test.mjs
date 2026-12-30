import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(join(root, 'demos/08-sky.html'), 'utf8');
const js = readFileSync(join(root, 'demos/sky-exa.js'), 'utf8');
const css = readFileSync(join(root, 'demos/sky-exa.css'), 'utf8');
const data = JSON.parse(readFileSync(join(root, 'demos/sky-exa.json'), 'utf8'));
const logo = readFileSync(join(root, 'assets/exa-logomark-white.svg'));

test('the sky lesson keeps search tags, a See the Systems link, and the explorer', () => {
  assert.match(html, /<link rel="canonical" href="https:\/\/seethesystems.com\/light-lab\/demos\/08-sky.html"/);
  assert.equal(html.includes('visit.js'), false);
  assert.equal(html.includes('href="https://seethesystems.com"'), true);
  assert.equal(html.includes('07-mirror.html') || html.includes('09-color.html'), false);
  assert.equal(JSON.parse(readFileSync(join(root, 'demos/sky-exa-config.json'), 'utf8')).apiBase, '');
  assert.match(html, /id="playDemo"/);
  assert.match(html, /id="stopDemo"/);
  assert.match(html, /src="sky-exa\.js"/);
  assert.match(html, /href="sky-exa\.css"/);
  assert.match(html, /rel="icon" href="\.\.\/assets\/favicon\.ico"/);
  assert.match(html, /Powered by Exa/);
  assert.doesNotMatch(html, /This week/);
  assert.doesNotMatch(html, /TimelessSans/);
  assert.equal([...html.matchAll(/<h1\b/g)].length, 1);
});

test('saved results stay local, the client has no secret, and live lookup uses the server', () => {
  assert.match(js, /fetch\("sky-exa\.json"\)/);
  assert.match(js, /apiUrl\("status\.json"\)/);
  assert.match(js, /savedOnly/);
  assert.doesNotMatch(js, /EXA_API_KEY|api\.exa\.ai/);
  assert.doesNotMatch(html, /EXA_API_KEY|server\.py/);
  assert.equal(existsSync(join(root, 'demos/server.py')), false);
  assert.equal(existsSync(join(root, 'assets/TimelessSansVF.woff2')), false);
  assert.equal(existsSync(join(root, 'brand/TimelessSansVF.woff2')), false);
  assert.equal(existsSync(join(root, 'assets/fonts/InstrumentSans.ttf')), true);
  assert.equal(existsSync(join(root, 'assets/fonts/OFL-InstrumentSans.txt')), true);
  assert.equal(JSON.parse(readFileSync(join(root, 'demos/api/status.json'), 'utf8')).live, false);
});

test('search can match saved events by place or date, and claims are chosen from saved records', () => {
  assert.match(js, /function findSavedAll/);
  assert.match(js, /if \(!place && !date\)/);
  assert.match(js, /showClaimPicker/);
  assert.match(js, /liveOn && !demoRunning \? "<form class='claimform'/);
  assert.match(js, /type:"week"/);
  assert.doesNotMatch(js, /Turn on live Exa/);
  assert.doesNotMatch(js, /Live lookup is off/);
  assert.ok(data.timeline.length >= 10);
  assert.equal(data.examples.length, 3);
  assert.equal(data.claims.length, 2);
  assert.equal(data.retrieved, 'December 29, 2026');
});

test('the recent-events tab uses the saved dates, and the Exa logomark is unchanged', () => {
  const dates = [...new Set(data.week.map((row) => row.date))].sort();
  assert.equal(dates[0], '2026-12-20');
  assert.equal(dates[dates.length - 1], '2026-12-29');
  assert.match(html, /Dec 20–29, 2026/);
  assert.match(js, /weekBtn/);
  assert.match(css, /\.barpower span\{display:inline\}/);
  assert.match(logo.toString('utf8'), /viewBox="0 0 214 204"/);
  assert.match(logo.toString('utf8'), /fill="#ffffff"/);
  assert.equal(logo.length, 850);
});

test('the guided demo can start from the button or ?demo=1 and can be stopped', () => {
  assert.match(js, /get\("demo"\) === "1"/);
  assert.match(js, /function startGuidedDemo/);
  assert.match(js, /function stopGuidedDemo/);
  assert.match(js, /New York, June 7 2023/);
  assert.match(js, /showClaim\(0\)/);
  assert.match(js, /showWeekItem\(0\)/);
  assert.match(js, /savedOnly/);
  assert.match(js, /demoRunning/);
});
