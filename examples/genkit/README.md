# Reproduce the Genkit case

The replay covers all four Genkit integrations changed in PR #7255. Each route uses the same five synthetic usage records and records the value returned by Genkit's `ai.generate()`.

| Route | Baseline passes | Candidate passes | Mixed-cache input tokens before → after |
| --- | ---: | ---: | ---: |
| Anthropic Stable | 2/5 | 5/5 | 32 → 1,200 |
| Anthropic Beta | 2/5 | 5/5 | 32 → 1,200 |
| Vertex AI Model Garden Legacy | 2/5 | 5/5 | 32 → 1,200 |
| Vertex AI Model Garden v2 | 2/5 | 5/5 | 32 → 1,200 |

Each route covers an ordinary request, a cache hit, a cache write, mixed cache usage, and zero input. The two SDK revisions, route names, and pack bytes are checked against the saved captures.

```sh
npm run check:genkit
```

## Record fresh captures

Use Bash, Git, Node.js 24, and Corepack. The replay ran with Node.js 24.19.0, pnpm 10.26.0, Anthropic SDK 0.97.1, and Anthropic Vertex SDK 0.16.0. The Genkit installations use their committed lockfiles.

```sh
set -eu
acceptance_dir="$(pwd -P)"
scratch="$(mktemp -d)"
pack="$acceptance_dir/packs/anthropic-usage/v1.json"
mkdir "$scratch/captures"
git clone https://github.com/genkit-ai/genkit.git "$scratch/genkit"
git -C "$scratch/genkit" fetch origin refs/pull/7255/head
git -C "$scratch/genkit" worktree add --detach "$scratch/baseline" 66269054149617493b8e8d32bfb95bc5f3daddcd
git -C "$scratch/genkit" worktree add --detach "$scratch/candidate" 2d469a37680f92b12ce61b4dd7945a0755aba44c

for revision in baseline candidate; do
  (
    cd "$scratch/$revision/js"
    corepack pnpm --filter '@genkit-ai/anthropic...' --filter '@genkit-ai/vertexai...' install --frozen-lockfile
    corepack pnpm -F '@genkit-ai/core' genversion
    corepack pnpm -r -F '@genkit-ai/core' -F '@genkit-ai/ai' -F genkit compile
  ) > "$scratch/$revision.build.log"

  (
    cd "$scratch/$revision/js/plugins/anthropic"
    cp "$acceptance_dir/examples/genkit/capture.ts" tests/sdk-acceptance-routes-probe.ts
    for route in stable beta; do
      node --import tsx tests/sdk-acceptance-routes-probe.ts "$pack" "$route" > "$scratch/captures/anthropic-$route-$revision.json"
    done
  )

  (
    cd "$scratch/$revision/js/plugins/vertexai"
    cp "$acceptance_dir/examples/genkit/vertex-capture.ts" tests/sdk-acceptance-vertex-capture.ts
    for route in legacy v2; do
      node --import tsx tests/sdk-acceptance-vertex-capture.ts "$pack" "$route" > "$scratch/captures/vertex-$route-$revision.json"
    done
  )
done

node examples/genkit/check.mjs "$scratch/captures"
```

The replay covers non-streaming requests and aggregate input token usage. It runs the SDKs over HTTP against local synthetic responses. For Vertex AI, the probe supplies a test credential through a stubbed GoogleAuth method. [Genkit #7255](https://github.com/genkit-ai/genkit/pull/7255)
