import { readFileSync, writeFileSync } from 'node:fs';
import Anthropic from '@anthropic-ai/sdk';
import { SCHEMA, SYSTEM, grade } from './triage.js';

const MODEL = process.env.MODEL ?? 'claude-opus-5-6';
const MIN_PASS_RATE = 0.9;
const CONCURRENCY = 5;

const cases = JSON.parse(readFileSync(new URL('cases.json', import.meta.url)));
const client = new Anthropic();

async function runCase({ id, report, expected }) {
  try {
    // No refusal fallback on purpose: another model's answer must not count towards this model's score.
    const res = await client.messages.create({
      model: MODEL,
      max_tokens: 16000,
      system: SYSTEM,
      messages: [{ role: 'user', content: `<report>${report}</report>` }],
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: SCHEMA } },
    });
    const row = { id, model: res.model, usage: res.usage, expected };
    // Refused or cut-off replies are reported on their own, not scored as wrong answers.
    if (res.stop_reason !== 'end_turn') return { ...row, status: res.stop_reason };
    const answer = JSON.parse(res.content.find((b) => b.type === 'text').text);
    return { ...row, status: 'graded', answer, ...grade(expected, answer) };
  } catch (err) {
    return { id, status: 'error', error: err.message };
  }
}

const rows = [];
for (let i = 0; i < cases.length; i += CONCURRENCY) {
  rows.push(...(await Promise.all(cases.slice(i, i + CONCURRENCY).map(runCase))));
}

const graded = rows.filter((r) => r.status === 'graded');
const rate = (field) => (graded.length ? graded.filter((r) => r[field]).length / graded.length : 0);
const tokens = (field) => rows.reduce((sum, r) => sum + (r.usage?.[field] ?? 0), 0);
const summary = {
  model: MODEL,
  date: new Date().toISOString(),
  cases: rows.length,
  graded: graded.length,
  passRate: rate('pass'),
  categoryAccuracy: rate('category'),
  severityAccuracy: rate('severity'),
  inputTokens: tokens('input_tokens'),
  outputTokens: tokens('output_tokens'),
};

for (const r of rows) {
  if (r.status !== 'graded') console.log(`NOT GRADED ${r.id}: ${r.error ?? r.status}`);
  else if (!r.pass) console.log(`FAIL ${r.id}: expected ${JSON.stringify(r.expected)}, got ${JSON.stringify(r.answer)}`);
}
console.log(summary);
writeFileSync('results.json', JSON.stringify({ summary, rows }, null, 2));

if (graded.length < rows.length || summary.passRate < MIN_PASS_RATE) process.exitCode = 1;
