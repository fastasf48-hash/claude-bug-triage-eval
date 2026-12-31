import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CATEGORIES, SEVERITIES, grade } from '../triage.js';

const cases = JSON.parse(readFileSync(new URL('../cases.json', import.meta.url)));
const RUNNER = fileURLToPath(new URL('../run.js', import.meta.url));

test('cases are unique, valid and not dominated by one answer', () => {
  assert.equal(new Set(cases.map((c) => c.id)).size, cases.length);
  assert.equal(new Set(cases.map((c) => c.report)).size, cases.length);
  const counts = {};
  for (const { id, expected } of cases) {
    assert.ok(CATEGORIES.includes(expected.category), id);
    assert.ok(SEVERITIES.includes(expected.severity), id);
    assert.equal(expected.severity === 'none', expected.category !== 'bug', id);
    const key = `${expected.category}/${expected.severity}`;
    counts[key] = (counts[key] ?? 0) + 1;
  }
  assert.ok(Math.max(...Object.values(counts)) / cases.length <= 0.25);
});

test('a case passes only when both fields match', () => {
  const expected = { category: 'bug', severity: 'major' };
  assert.equal(grade(expected, expected).pass, true);
  assert.deepEqual(grade(expected, { category: 'bug', severity: 'minor' }), { category: true, severity: false, pass: false });
  assert.equal(grade(expected, { category: 'question', severity: 'major' }).pass, false);
});

// Runs the real runner against a fake local API, so no key is needed and nothing is billed.
async function runWith(t, reply) {
  const server = http.createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req) body += chunk;
    const content = JSON.parse(body).messages[0].content;
    const { status = 200, stop_reason = 'end_turn', text } = reply(cases.find((c) => content.includes(c.report)));
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify(
        status === 200
          ? { id: 'msg_test', type: 'message', role: 'assistant', model: 'fake', stop_reason, content: text ? [{ type: 'text', text }] : [], usage: { input_tokens: 1, output_tokens: 1 } }
          : { type: 'error', error: { type: 'invalid_request_error', message: 'fake failure' } },
      ),
    );
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const cwd = mkdtempSync(join(tmpdir(), 'eval-'));
  t.after(() => {
    server.close();
    rmSync(cwd, { recursive: true });
  });
  const env = { ...process.env, ANTHROPIC_API_KEY: 'test', ANTHROPIC_BASE_URL: `http://127.0.0.1:${server.address().port}` };
  const code = await new Promise((resolve) => execFile(process.execPath, [RUNNER], { cwd, env }, (err) => resolve(err?.code ?? 0)));
  return { code, ...JSON.parse(readFileSync(join(cwd, 'results.json'))) };
}

test('all correct answers score 100% and exit 0', async (t) => {
  const { code, summary } = await runWith(t, (c) => ({ text: JSON.stringify(c.expected) }));
  assert.equal(code, 0);
  assert.equal(summary.passRate, 1);
  assert.equal(summary.graded, cases.length);
});

test('one constant answer scores badly and exits 1', async (t) => {
  const { code, summary } = await runWith(t, () => ({ text: '{"category":"bug","severity":"major"}' }));
  assert.equal(code, 1);
  assert.equal(summary.passRate, 0.2);
});

test('refusals, cut-off replies and API errors are not scored as wrong answers, but fail the run', async (t) => {
  const odd = {
    [cases[0].id]: { stop_reason: 'refusal' },
    [cases[1].id]: { stop_reason: 'max_tokens', text: '{"cat' },
    [cases[2].id]: { status: 400 },
  };
  const { code, summary, rows } = await runWith(t, (c) => odd[c.id] ?? { text: JSON.stringify(c.expected) });
  assert.equal(code, 1);
  assert.equal(summary.passRate, 1);
  assert.equal(summary.graded, cases.length - 3);
  assert.deepEqual(rows.slice(0, 3).map((r) => r.status), ['refusal', 'max_tokens', 'error']);
});
