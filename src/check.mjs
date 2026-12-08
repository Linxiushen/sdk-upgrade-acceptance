import { createHash } from 'node:crypto';

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
const isCount = (value) => Number.isSafeInteger(value) && value >= 0;
const isId = (value) => typeof value === 'string' && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value);
const isRevision = (value) => typeof value === 'string' && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(value);

export const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

function collectCases(cases, valid, label) {
  if (!Array.isArray(cases)) {
    throw new Error(`${label} must be an array`);
  }
  const byId = new Map();
  for (const item of cases) {
    if (!isObject(item) || !isId(item.id) || !valid(item)) {
      throw new Error(`Invalid ${label} entry`);
    }
    if (byId.has(item.id)) {
      throw new Error(`Duplicate case ${item.id} in ${label}`);
    }
    byId.set(item.id, item);
  }
  return byId;
}

function checkPack(pack) {
  if (!isObject(pack) || pack.schemaVersion !== 1 || !isId(pack.id) ||
      typeof pack.version !== 'string' || !/^\d+\.\d+\.\d+$/.test(pack.version)) {
    throw new Error('Invalid pack metadata');
  }
  const cases = collectCases(pack.cases, (item) => isCount(item.expectedInputTokens), 'pack cases');
  if (cases.size === 0) {
    throw new Error('The pack must contain at least one case');
  }
  return cases;
}

function checkCapture(capture, packHash, cases, label) {
  if (!isObject(capture) || capture.schemaVersion !== 1 || !isRevision(capture.revision)) {
    throw new Error(`Invalid ${label} metadata, expected a full Git revision`);
  }
  if (capture.packSha256 !== packHash) {
    throw new Error(`The ${label} capture was produced for different pack bytes`);
  }
  const observed = collectCases(capture.cases, (item) => isCount(item.inputTokens), `${label} cases`);
  for (const id of observed.keys()) {
    if (!cases.has(id)) {
      throw new Error(`Unknown case ${id} in ${label}`);
    }
  }
  return observed;
}

function outcome(observed, id, expected) {
  const actual = observed.get(id)?.inputTokens ?? null;
  const status = actual === null ? 'missing' : actual === expected ? 'pass' : 'mismatch';
  return { status, actual };
}

export function evaluate(packBytes, candidate, baseline, expectedRevision) {
  const pack = JSON.parse(packBytes);
  const packHash = sha256(packBytes);
  const expectedCases = checkPack(pack);
  const candidateCases = checkCapture(candidate, packHash, expectedCases, 'candidate');
  if (!isRevision(expectedRevision) || candidate.revision !== expectedRevision) {
    throw new Error('Candidate capture does not match the requested Git revision');
  }
  const baselineCases = baseline === undefined ? null : checkCapture(baseline, packHash, expectedCases, 'baseline');
  const results = [];
  for (const [id, item] of expectedCases) {
    const expected = item.expectedInputTokens;
    const current = outcome(candidateCases, id, expected);
    const prior = baselineCases ? outcome(baselineCases, id, expected) : null;
    results.push({ id, expected, candidate: current, baseline: prior });
  }
  return {
    schemaVersion: 1,
    verdict: results.every((item) => item.candidate.status === 'pass') ? 'pass' : 'fail',
    pack: { id: pack.id, version: pack.version, sha256: packHash },
    candidateRevision: candidate.revision,
    baselineRevision: baseline?.revision ?? null,
    results,
  };
}
