import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { sha256 } from '../src/check.mjs';

const cli = fileURLToPath(new URL('../src/cli.mjs', import.meta.url));
const packPath = fileURLToPath(new URL('../packs/anthropic-usage/v1.json', import.meta.url));
const packBytes = readFileSync(packPath);
const pack = JSON.parse(packBytes);
const candidateRevision = 'a'.repeat(40);
const baselineRevision = 'b'.repeat(40);

test('accepts a passing candidate and reports the before/after mismatch', (t) => {
  const { candidatePath, baselinePath } = makeCaptures(t);
  const stdout = execFileSync(process.execPath, [
    cli, '--pack', packPath, '--candidate', candidatePath, '--baseline', baselinePath, '--revision', candidateRevision,
  ]);
  const report = JSON.parse(stdout);
  assert.equal(report.verdict, 'pass');
  assert.equal(report.candidateRevision, candidateRevision);
  assert.equal(report.baselineRevision, baselineRevision);
  const mixed = report.results.find(({ id }) => id === 'mixed-cache');
  assert.deepEqual(mixed, {
    id: 'mixed-cache', expected: 1200,
    candidate: { actual: 1200, status: 'pass' },
    baseline: { actual: 32, status: 'mismatch' },
  });
});

test('fails when the candidate has missing cases or a mismatched count', (t) => {
  const { candidate, candidatePath } = makeCaptures(t);
  candidate.cases.pop();
  candidate.cases[0].inputTokens = 0;
  writeFileSync(candidatePath, JSON.stringify(candidate));
  const result = spawnSync(process.execPath, [cli, '--pack', packPath, '--candidate', candidatePath, '--revision', candidateRevision]);
  assert.equal(result.status, 1);
  assert.equal(result.stderr.length, 0);
  const report = JSON.parse(result.stdout);
  assert.equal(report.verdict, 'fail');
  assert.equal(report.results[0].candidate.status, 'mismatch');
  assert.deepEqual(report.results.at(-1).candidate, { actual: null, status: 'missing' });
});

test('rejects a stale candidate even when its recorded counts match', (t) => {
  const { candidatePath } = makeCaptures(t);
  const result = spawnSync(process.execPath, [
    cli, '--pack', packPath, '--candidate', candidatePath, '--revision', baselineRevision,
  ], { encoding: 'utf8' });
  assert.equal(result.status, 2);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, /requested Git revision/);
  const unpinned = spawnSync(process.execPath, [cli, '--pack', packPath, '--candidate', candidatePath], { encoding: 'utf8' });
  assert.equal(unpinned.status, 2);
  assert.match(unpinned.stderr, /--revision GIT_SHA/);
});

test('checks pack binding and rejects duplicate or foreign case ids', (t) => {
  const { candidate, candidatePath } = makeCaptures(t);
  const cases = candidate.cases;
  for (const [invalid, message] of [
    [{ ...candidate, packSha256: '0'.repeat(64) }, /different pack bytes/],
    [{ ...candidate, cases: [...cases, cases[0]] }, /Duplicate case/],
    [{ ...candidate, cases: [...cases, { id: 'foreign-case', inputTokens: 0 }] }, /Unknown case/],
    [{ ...candidate, cases: [{ id: cases[0].id, inputTokens: -1 }] }, /Invalid candidate cases/],
  ]) {
    writeFileSync(candidatePath, JSON.stringify(invalid));
    const result = spawnSync(process.execPath, [cli, '--pack', packPath, '--candidate', candidatePath, '--revision', candidateRevision], { encoding: 'utf8' });
    assert.equal(result.status, 2);
    assert.match(result.stderr, message);
  }
});

function makeCaptures(t) {
  const dir = mkdtempSync(join(tmpdir(), 'sdk-acceptance-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const candidatePath = join(dir, 'candidate.json');
  const baselinePath = join(dir, 'baseline.json');
  const candidate = {
    schemaVersion: 1,
    packSha256: sha256(packBytes),
    revision: candidateRevision,
    cases: pack.cases.map((item) => ({ id: item.id, inputTokens: item.expectedInputTokens })),
  };
  const baseline = {
    ...candidate,
    revision: baselineRevision,
    cases: pack.cases.map((item) => ({ id: item.id, inputTokens: item.providerUsage.input_tokens })),
  };
  writeFileSync(candidatePath, JSON.stringify(candidate));
  writeFileSync(baselinePath, JSON.stringify(baseline));
  return { candidate, candidatePath, baselinePath };
}
