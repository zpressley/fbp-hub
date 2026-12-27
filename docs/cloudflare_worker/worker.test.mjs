// Auction routes of the Worker: who gets X-FBP-Team. Run: node --test docs/cloudflare_worker/worker.test.mjs
// Discord and the bot are stubbed; nothing leaves the machine.
import test from 'node:test';
import assert from 'node:assert/strict';
import worker from './worker.js';

const ENV = { BOT_API_URL: 'https://bot.test', BOT_API_KEY: 'key' };
const TOKENS = { 'war-token': '664280448788201522', 'ham-token': '347571660230230017', 'stranger-token': '1' };

/** Calls the Worker with Discord and the bot stubbed; returns the response and what the bot was sent. */
async function call(method, path, { token, body } = {}) {
  const botCalls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    if (String(url).startsWith('https://discord.com/')) {
      const id = TOKENS[(init.headers.Authorization || '').replace('Bearer ', '')];
      return id ? new Response(JSON.stringify({ id })) : new Response('{}', { status: 401 });
    }
    botCalls.push({ url: String(url), method: init.method || 'GET', headers: init.headers || {}, body: init.body });
    return new Response('{"ok":true}', { headers: { 'Content-Type': 'application/json' } });
  };
  try {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const req = new Request(`https://worker.test${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
    const res = await worker.fetch(req, ENV);
    return { res, botCalls };
  } finally {
    globalThis.fetch = realFetch;
  }
}

test('a bid without a login is refused and never reaches the bot', async () => {
  const { res, botCalls } = await call('POST', '/api/auction/bid', { body: { team: 'WAR', prospect_id: '1', amount: 10, bid_type: 'OB' } });
  assert.equal(res.status, 401);
  assert.equal(botCalls.length, 0);
});

test('a bid carries the team Discord vouches for, whatever the body says', async () => {
  const body = { team: 'WIZ', prospect_id: '1', amount: 10, bid_type: 'OB' };
  const { res, botCalls } = await call('POST', '/api/auction/bid', { token: 'ham-token', body });
  assert.equal(res.status, 200);
  assert.equal(botCalls[0].url, 'https://bot.test/api/auction/bid');
  assert.equal(botCalls[0].headers['X-FBP-Team'], 'HAM');
  assert.equal(botCalls[0].headers['X-API-Key'], 'key');
  assert.deepEqual(JSON.parse(botCalls[0].body), body);
});

test('match and forfeit carry the verified team; a non-manager is refused', async () => {
  const ok = await call('POST', '/api/auction/match', { token: 'war-token', body: { prospect_id: '1', decision: 'match' } });
  assert.equal(ok.botCalls[0].headers['X-FBP-Team'], 'WAR');
  const no = await call('POST', '/api/auction/match', { token: 'stranger-token', body: { prospect_id: '1', decision: 'match' } });
  assert.equal(no.res.status, 403);
  assert.equal(no.botCalls.length, 0);
});

test('the board is public: no login, no team header', async () => {
  const { res, botCalls } = await call('GET', '/api/auction/current');
  assert.equal(res.status, 200);
  assert.equal(botCalls[0].headers['X-FBP-Team'], undefined);
  assert.equal(botCalls[0].headers['X-API-Key'], 'key');
});

test('the board with a login sends that team; a stale login still gets the public board', async () => {
  const mine = await call('GET', '/api/auction/current', { token: 'war-token' });
  assert.equal(mine.botCalls[0].headers['X-FBP-Team'], 'WAR');
  const stale = await call('GET', '/api/auction/current', { token: 'expired' });
  assert.equal(stale.res.status, 200);
  assert.equal(stale.botCalls[0].headers['X-FBP-Team'], undefined);
});

test('prospect search passes the query through', async () => {
  const { botCalls } = await call('GET', '/api/auction/prospects?q=doe');
  assert.equal(botCalls[0].url, 'https://bot.test/api/auction/prospects?q=doe');
});

test('auction admin tools: admins only, and the bot is told which admin', async () => {
  const anon = await call('POST', '/api/admin/auction/resolve-now', { body: {} });
  assert.equal(anon.res.status, 401);
  const manager = await call('POST', '/api/admin/auction/resolve-now', { token: 'ham-token', body: {} });
  assert.equal(manager.res.status, 403);
  assert.equal(manager.botCalls.length, 0);
  const admin = await call('POST', '/api/admin/auction/bids/remove', { token: 'war-token', body: { bid_id: 'x' } });
  assert.equal(admin.botCalls[0].headers['X-FBP-Team'], 'WAR');
  const list = await call('GET', '/api/admin/auction/bids', { token: 'war-token' });
  assert.equal(list.botCalls[0].headers['X-FBP-Team'], 'WAR');
});
