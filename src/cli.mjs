import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { evaluate } from './check.mjs';

const usage = 'Usage: node src/cli.mjs --pack PATH --candidate PATH --revision GIT_SHA [--baseline PATH]';

async function run() {
  const { values } = parseArgs({
    options: {
      pack: { type: 'string' },
      candidate: { type: 'string' },
      baseline: { type: 'string' },
      revision: { type: 'string' },
      help: { type: 'boolean' },
    },
  });
  if (values.help) {
    console.log(usage);
    return;
  }
  if (!values.pack || !values.candidate || !values.revision) {
    throw new Error(usage);
  }
  const readJson = async (filename) => JSON.parse(await readFile(filename, 'utf8'));
  const [pack, candidate, baseline] = await Promise.all([
    readFile(values.pack),
    readJson(values.candidate),
    values.baseline === undefined ? undefined : readJson(values.baseline),
  ]);
  const report = evaluate(pack, candidate, baseline, values.revision);
  console.log(JSON.stringify(report, null, 2));
  process.exitCode = report.verdict === 'pass' ? 0 : 1;
}

run().catch((error) => {
  console.error(error.message);
  process.exitCode = 2;
});
