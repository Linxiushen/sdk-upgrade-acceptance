# SDK Upgrade Acceptance

Compare the behavior of two model SDK revisions using the same fixtures. The CLI checks the candidate against explicit expectations and emits a JSON report with the cases, observed values, pack hash, and Git revisions. It works locally and in the receiving team's CI.

The first pack covers Anthropic input token accounting. A usage response may report uncached input, cache reads, and cache creation separately. When an integration promises an aggregate input count, it should include all three components exactly once. Rates for each category are a separate billing concern. [Anthropic prompt caching documentation](https://platform.claude.com/docs/en/build-with-claude/prompt-caching)

## Run the offline example

Use Node.js 22 or later. The example uses built-in Node modules and synthetic usage records.

```sh
npm test
npm run demo
node src/cli.mjs --pack packs/anthropic-usage/v1.json --baseline .acceptance/baseline.json --candidate .acceptance/candidate.json --revision 2222222222222222222222222222222222222222
```

The demo records observations from two example functions. One reads uncached input only. The other includes both cache fields. The revisions in this example are placeholders. In the mixed-cache case, the baseline reports 32, the candidate reports 1,200, and the expected total is 1,200. Both functions pass the ordinary and zero-input cases.

| Case | Expected | Demo baseline | Demo candidate |
| --- | ---: | ---: | ---: |
| Ordinary request | 125 | 125 | 125 |
| Cache hit | 500 | 20 | 500 |
| Cache write | 300 | 12 | 300 |
| Mixed cache | 1,200 | 32 | 1,200 |
| Zero input | 0 | 0 | 0 |

## Check an integration upgrade

1. Choose a baseline commit and the candidate commit. Run your application adapter on each checked-out revision against the same pack. Feed each synthetic usage record into the adapter and capture the input token count it actually emits.
2. Write one JSON capture per revision. Set `packSha256` to the SHA-256 of the pack file bytes, `revision` to the full checked-out Git SHA, and record each observed case by `id`.
3. Run the check with the candidate revision from your CI checkout. Archive the result in the PR's CI job. Use `--baseline` to include the comparison.

```json
{
  "schemaVersion": 1,
  "packSha256": "<sha256 of pack file bytes>",
  "revision": "<full Git commit SHA>",
  "cases": [
    { "id": "ordinary-request", "inputTokens": 125 },
    { "id": "cache-hit", "inputTokens": 500 },
    { "id": "cache-write", "inputTokens": 300 },
    { "id": "mixed-cache", "inputTokens": 1200 },
    { "id": "zero-input", "inputTokens": 0 }
  ]
}
```

```sh
node src/cli.mjs --pack packs/anthropic-usage/v1.json --baseline baseline.json --candidate candidate.json --revision "$(git rev-parse HEAD)" > acceptance.json
```

Exit code `0` means every candidate case passed. Code `1` means a count differed or a required case was missing. Code `2` means an input was invalid, the pack changed, or the candidate report named a different revision. The receiving team's CI controls how the captures are generated.

## Case study

Genkit's Anthropic and Vertex AI integrations provided the original use case. In the PR's regression fixture, 7 uncached input tokens, 8,993 cache-read tokens, and 1,000 cache-creation tokens should yield an aggregate of 10,000 input tokens. The PR is open as of December 8, 2026. The demo above uses independent synthetic fixtures for the same accounting contract. [Genkit upstream PR #7255](https://github.com/genkit-ai/genkit/pull/7255)

The real SDK replay covers Anthropic Stable, Anthropic Beta, Vertex AI Model Garden Legacy, and Vertex AI Model Garden v2. All four routes passed 2 of 5 cases at the baseline and 5 of 5 at the PR head. Run `npm run check:genkit` to verify the eight saved captures. [Reproduce the Genkit case](examples/genkit/README.md)

## Pilot inquiries

If you are upgrading a model SDK and want help producing a reproducible before-and-after report, include the package, the two versions, and the application behavior you need to verify. [Project inquiry form](https://leon-ai-workflows.pages.dev/start-project)
