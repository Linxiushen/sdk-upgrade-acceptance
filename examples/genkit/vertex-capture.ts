import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import { resolve } from 'node:path';
import { mock } from 'node:test';
import { genkit } from 'genkit';
import {
  claudeSonnet4,
  vertexAIModelGarden,
  vertexModelGarden,
} from '../src/modelgarden/index.js';

type PackCase = { id: string; providerUsage: Record<string, number> };

const projectId = 'synthetic-vertex-project';
const location = 'us-central1';
const modelVersion = 'claude-sonnet-4@20250514';
const authorization = 'Bearer loopback-fixture';
const predictPath =
  '/v1/projects/' + projectId + '/locations/' + location +
  '/publishers/anthropic/models/' + modelVersion + ':rawPredict';

async function main() {
  const [packPath, route] = process.argv.slice(2);
  assert(packPath && (route === 'legacy' || route === 'v2'),
    'Usage: vertex-capture.ts <pack.json> <legacy|v2>');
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

  const revision = execFileSync('git', ['rev-parse', 'HEAD'], {
    encoding: 'utf8',
    windowsHide: true,
  }).trim();
  assert.match(revision, /^[a-f0-9]{40}$/);
  execFileSync('git', ['diff', '--quiet', 'HEAD', '--'], { windowsHide: true });
  const packSha256 = createHash('sha256').update(packBytes).digest('hex');

  // Replace the SDK's credential lookup only. The underlying SDK still sends
  // an HTTP request to the local Vertex endpoint and parses its response.
  const requireFromPlugin = createRequire(resolve(process.argv[1]));
  const requireFromVertexSdk = createRequire(requireFromPlugin.resolve('@anthropic-ai/vertex-sdk'));
  const { GoogleAuth } = requireFromVertexSdk('google-auth-library');
  const mockAuth = mock.method(GoogleAuth.prototype, 'getClient', async () => ({
    projectId,
    getRequestHeaders: async () => ({ authorization }),
  }));
  delete process.env.GCLOUD_SERVICE_ACCOUNT_CREDS;

  let providerUsage: Record<string, number> = {};
  let observedRequests: Array<{ path: string; version: unknown; stream: unknown }> = [];
  const server = createServer(async (request, response) => {
    if (request.method !== 'POST' || request.url !== predictPath ||
        request.headers.authorization !== authorization) {
      response.writeHead(400).end();
      return;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    observedRequests.push({
      path: request.url,
      version: body.anthropic_version,
      stream: body.stream,
    });
    const message = {
      id: 'msg_vertex_usage_pack_replay',
      type: 'message',
      role: 'assistant',
      model: modelVersion,
      content: [{ type: 'text', text: 'Synthetic response.', citations: null }],
      stop_reason: 'end_turn',
      stop_sequence: null,
      usage: { ...providerUsage, output_tokens: 50 },
    };
    response.writeHead(200, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify(message));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address() as AddressInfo;
  process.env.ANTHROPIC_VERTEX_BASE_URL = 'http://127.0.0.1:' + address.port + '/v1';

  try {
    const options = { projectId, location };
    const plugin = route === 'legacy'
      ? vertexAIModelGarden({ ...options, models: [claudeSonnet4] })
      : vertexModelGarden(options);
    const model = route === 'legacy'
      ? claudeSonnet4.withConfig({ version: modelVersion })
      : vertexModelGarden.model(modelVersion);
    const ai = genkit({ plugins: [plugin] });
    if (route === 'legacy') {
      // The legacy plugin name differs from its models' vertexai namespace.
      await ai.registry.initializePlugin('vertexAIModelGarden');
    }
    const cases = [];
    for (const { id, providerUsage: usage } of pack.cases) {
      providerUsage = usage;
      observedRequests = [];
      const response = await ai.generate({ model, prompt: 'Replay' });
      assert.deepEqual(observedRequests, [
        { path: predictPath, version: 'vertex-2023-10-16', stream: false },
      ], id);
      assert.equal(response.text, 'Synthetic response.', id);
      const inputTokens = response.usage?.inputTokens;
      assert(typeof inputTokens === 'number' && Number.isSafeInteger(inputTokens) && inputTokens >= 0, id);
      cases.push({ id, inputTokens });
    }
    console.log(JSON.stringify({
      schemaVersion: 1,
      revision,
      packSha256,
      route: 'vertex-' + route,
      cases,
    }, null, 2));
  } finally {
    mockAuth.mock.restore();
    const closed = once(server, 'close');
    server.close();
    await closed;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 2;
});
