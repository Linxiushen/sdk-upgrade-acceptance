import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { genkit } from 'genkit';
import { anthropic } from '../src/index.js';

type PackCase = { id: string; providerUsage: Record<string, number> };
const model = 'claude-3-5-haiku';
const placeholderKey = 'local-replay-placeholder';

async function main() {
  const [packPath] = process.argv.slice(2);
  assert(packPath, 'Pass the path to the Anthropic usage pack.');
  const packBytes = readFileSync(packPath);
  const pack = JSON.parse(packBytes.toString('utf8')) as {
    schemaVersion: number;
    id: string;
    cases: PackCase[];
  };
  assert.equal(pack.schemaVersion, 1);
  assert.equal(pack.id, 'anthropic-input-usage');
  assert(pack.cases.length > 0, 'The pack must contain at least one case.');
  assert.equal(new Set(pack.cases.map(({ id }) => id)).size, pack.cases.length);

  const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', windowsHide: true }).trim();
  assert.match(revision, /^[a-f0-9]{40}$/);
  execFileSync('git', ['diff', '--quiet', 'HEAD', '--'], { windowsHide: true });
  const packSha256 = createHash('sha256').update(packBytes).digest('hex');

  let providerUsage: Record<string, number> = {};
  let requestPaths: Array<string | undefined> = [];
  const server = createServer((request, response) => {
    requestPaths.push(request.url);
    if (request.method !== 'POST' || request.headers['x-api-key'] !== placeholderKey) {
      response.writeHead(400).end();
      return;
    }
    const message = {
      id: 'msg_cache_usage_pack_replay',
      type: 'message',
      role: 'assistant',
      model,
      content: [{ type: 'text', text: 'Synthetic response.', citations: null }],
      stop_reason: 'end_turn',
      stop_sequence: null,
      usage: { ...providerUsage, output_tokens: 50 },
    };
    request.resume();
    request.on('end', () => {
      response.writeHead(200, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(message));
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  for (const key of Object.keys(process.env)) {
    if (key.toUpperCase().startsWith('ANTHROPIC_')) delete process.env[key];
  }
  const address = server.address() as AddressInfo;
  process.env.ANTHROPIC_BASE_URL = 'http://127.0.0.1:' + address.port;

  try {
    const stable = genkit({ plugins: [anthropic({ apiKey: placeholderKey, apiVersion: 'stable' })] });
    const beta = genkit({ plugins: [anthropic({ apiKey: placeholderKey, apiVersion: 'beta' })] });
    const request = { model: 'anthropic/' + model, prompt: 'Replay' };
    const cases = [];
    for (const { id, providerUsage: usage } of pack.cases) {
      providerUsage = usage;
      requestPaths = [];
      const stableResponse = await stable.generate(request);
      const betaResponse = await beta.generate(request);
      assert.deepEqual(requestPaths, ['/v1/messages', '/v1/messages?beta=true'], id);
      assert.equal(stableResponse.text, 'Synthetic response.', id);
      assert.equal(betaResponse.text, stableResponse.text, id);
      assert.equal(betaResponse.usage?.inputTokens, stableResponse.usage?.inputTokens, id);
      const inputTokens = stableResponse.usage?.inputTokens;
      assert(typeof inputTokens === 'number' && Number.isSafeInteger(inputTokens) && inputTokens >= 0, id);
      cases.push({ id, inputTokens });
    }
    console.log(JSON.stringify({ schemaVersion: 1, revision, packSha256, cases }, null, 2));
  } finally {
    const closed = once(server, 'close');
    server.close();
    await closed;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 2;
});
