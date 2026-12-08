# Reproduce the Genkit case

This replay exercises the actual Genkit Anthropic plugin with the Anthropic SDK. A local HTTP server returns the five synthetic usage records in the pack. Each revision calls both the stable and beta message APIs, and the probe checks that the routes and aggregate counts agree. The two Git revisions and the pack bytes are pinned.

| Revision | Ordinary | Cache hit | Cache write | Mixed cache | Zero |
| --- | ---: | ---: | ---: | ---: | ---: |
| Baseline | 125 | 20 | 12 | 32 | 0 |
| PR candidate | 125 | 500 | 300 | 1,200 | 0 |

Check the saved captures from this repository's root:

```sh
node src/cli.mjs --pack packs/anthropic-usage/v1.json --baseline examples/genkit/baseline.json --candidate examples/genkit/candidate.json --revision 2d469a37680f92b12ce61b4dd7945a0755aba44c
```

To create fresh captures, use bash with Git, Node.js 24 and Corepack. The replay was run with Node.js 24.19.0, pnpm 10.26.0 and Anthropic SDK 0.97.1. Run these commands in the root of a clean checkout of this project. The Genkit installations use their committed lockfiles.

```sh
set -eu
acceptance_dir="$(pwd -P)"
scratch="$(mktemp -d)"
git clone https://github.com/genkit-ai/genkit.git "$scratch/genkit"
git -C "$scratch/genkit" fetch origin refs/pull/7255/head
git -C "$scratch/genkit" worktree add --detach "$scratch/base" 66269054149617493b8e8d32bfb95bc5f3daddcd
git -C "$scratch/genkit" worktree add --detach "$scratch/candidate" 2d469a37680f92b12ce61b4dd7945a0755aba44c

for revision in base candidate; do
  (
    cd "$scratch/$revision/js"
    corepack pnpm --filter '@genkit-ai/anthropic...' install --frozen-lockfile
    corepack pnpm -F '@genkit-ai/core' genversion
    corepack pnpm -r -F '@genkit-ai/core' -F '@genkit-ai/ai' -F genkit compile
    cd plugins/anthropic
    cp "$acceptance_dir/examples/genkit/capture.ts" tests/sdk-acceptance-pack-probe.ts
  ) > "$scratch/$revision.build.log"
  (
    cd "$scratch/$revision/js/plugins/anthropic"
    node --import tsx tests/sdk-acceptance-pack-probe.ts "$acceptance_dir/packs/anthropic-usage/v1.json"
  ) > "$scratch/$revision.json"
done

node src/cli.mjs --pack packs/anthropic-usage/v1.json --baseline "$scratch/base.json" --candidate "$scratch/candidate.json" --revision "$(git -C "$scratch/candidate" rev-parse HEAD)"
```

The reproduction covers aggregate input token usage through Genkit's stable and beta Anthropic clients. It uses synthetic responses and a placeholder API key. The upstream PR also proposes changes to the Vertex AI integrations, which have their own tests. [Genkit #7255](https://github.com/genkit-ai/genkit/pull/7255)
