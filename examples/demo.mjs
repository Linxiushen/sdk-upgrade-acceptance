import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { sha256 } from '../src/check.mjs';

const packBytes = await readFile(new URL('../packs/anthropic-usage/v1.json', import.meta.url));
const pack = JSON.parse(packBytes);
const output = new URL('../.acceptance/', import.meta.url);
await mkdir(output, { recursive: true });

const demoAdapters = {
  baseline: (usage) => usage.input_tokens,
  candidate: (usage) =>
    usage.input_tokens + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0),
};

for (const [index, [name, readTokens]] of Object.entries(demoAdapters).entries()) {
  const capture = {
    schemaVersion: 1,
    packSha256: sha256(packBytes),
    revision: String(index + 1).repeat(40),
    cases: pack.cases.map(({ id, providerUsage }) => ({ id, inputTokens: readTokens(providerUsage) })),
  };
  await writeFile(new URL(`${name}.json`, output), JSON.stringify(capture, null, 2) + '\n');
}
