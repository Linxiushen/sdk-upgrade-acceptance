import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluate } from '../../src/check.mjs';

const routes = ['anthropic-stable', 'anthropic-beta', 'vertex-legacy', 'vertex-v2'];
const baselineRevision = '66269054149617493b8e8d32bfb95bc5f3daddcd';
const candidateRevision = '2d469a37680f92b12ce61b4dd7945a0755aba44c';

async function main() {
  const [directory, ...extra] = process.argv.slice(2);
  assert.equal(extra.length, 0, 'Usage: node examples/genkit/check.mjs [capture-directory]');
  const captureDirectory = directory
    ? resolve(directory)
    : fileURLToPath(new URL('./captures/', import.meta.url));
  const pack = await readFile(new URL('../../packs/anthropic-usage/v1.json', import.meta.url));
  const readCapture = async (route, stage) => {
    const name = `${route}-${stage}.json`;
    const capture = JSON.parse(await readFile(join(captureDirectory, name), 'utf8'));
    assert.equal(capture.route, route, `Capture route mismatch in ${name}`);
    return capture;
  };
  const runs = [];
  for (const route of routes) {
    const [baseline, candidate] = await Promise.all([
      readCapture(route, 'baseline'),
      readCapture(route, 'candidate'),
    ]);
    assert.equal(baseline.revision, baselineRevision, `Baseline revision mismatch for ${route}`);
    runs.push({ route, ...evaluate(pack, candidate, baseline, candidateRevision) });
  }
  const passed = runs.every((run) => run.verdict === 'pass');
  console.log(JSON.stringify({ verdict: passed ? 'pass' : 'fail', runs }, null, 2));
  process.exitCode = passed ? 0 : 1;
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 2;
});
