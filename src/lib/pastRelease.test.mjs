import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchPastRelease } from './pastRelease.ts';

const page = (status, body, type = 'text/html') => new Response(body, { status, headers: { 'Content-Type': type } });
const answers = (...list) => { const ask = async () => { ask.times += 1; return list.shift(); }; ask.times = 0; return ask; };

test('a request no program saw is sent again until ours answers', async () => {
  const ask = answers(page(404, '<title>Deployment Not Found</title>'), page(200, '{}', 'application/json'));
  assert.equal((await fetchPastRelease(ask)).status, 200);
  assert.equal(ask.times, 2);
});

test('our own answers, a 500 that may have saved and other pages are never sent again', async () => {
  for (const answer of [page(404, '{"error":{}}', 'application/json'), page(500, ''), page(404, '<title>Nothing</title>'), page(200, 'Deployment Not Found')]) {
    const ask = answers(answer);
    assert.equal(await fetchPastRelease(ask), answer);
    assert.equal(ask.times, 1);
    assert.equal(answer.bodyUsed, false);
  }
});
