# Private model deployment (DeepSeek) — decision record and runbook

Author: Rishi · Status: **backend ready, nothing deployed, tier switched off** · 8 December 2026 (deployment target updated to GCP Cloud Run, 28 December 2026)

> **Note:** For the backend's own hosting, deployment moved from Render to **GCP Cloud Run (`europe-west2`)** on 26 Dec 2026. The `backends.json` config also defines a `private-gcp-ollama` slot (IAP tunnel with custom CA bundle support currently in progress in `llm_dispatch.py` / `backends.example.json`) alongside `cloud-deepseek` and `private-gpu-deepseek`. All private backends remain off by default.

## What exists today

Amaan's multi-backend dispatcher already has two DeepSeek slots on the `private` tier: **`cloud-deepseek`**
(managed or dedicated, in a cloud region; this document) and `private-gpu-deepseek` (future, our own GPUs).
`llm_dispatch.py` routes them to OpenAI-compatible endpoints, refuses public AI hosts, and the AI Studio screen shows a card
for each. This change makes them DeepSeek-ready and keeps them **visible but disabled** until we choose to switch one on
(the table uses the `cloud-deepseek` names; `private-gpu-deepseek` has the same switches under `PRIVATE_GPU_DEEPSEEK_*`):

| Control | Where | Effect |
| --- | --- | --- |
| `CLOUD_DEEPSEEK_BASE_URL` | env | Empty = "Not yet provisioned." (the card shows a lock and this note) |
| `CLOUD_DEEPSEEK_ENABLED` | env, default off | Even with a URL, the card stays greyed ("Installed but switched off until approved.") until this is `true` |
| `PRIVATE_LLM_ALLOWED_HOSTS` | env | The endpoint's host must be listed, or startup fails |
| `disallowed_private_hosts` | `backends.json` | `api.deepseek.com` and `chat.deepseek.com` are refused for this tier, even when switched off |
| `strip_reasoning` | `backends.json`, default on | `<think>…</think>` is removed before the answer reaches the guard or the lawyer; a reply that is only reasoning fails closed |

The disabled state is enforced on the server (`for_tier` raises), not just greyed in the browser.

## The one rule: self-host the weights, never call DeepSeek's own API

DeepSeek's hosted app and API are operated from China. Client material must never go there. The open
weights (MIT licence) running on **infrastructure we control, in a UK region**, are a different thing, and
that is the only thing this tier is for. The code enforces it with the host blocklist above.

## Options (verify prices and availability on the day; sources dated Dec 2026)

| | A. Managed, in-region | B. Dedicated GPU, self-hosted |
| --- | --- | --- |
| What | AWS Bedrock London (`eu-west-2`) lists DeepSeek V3.x on demand; Azure Foundry lists DeepSeek V3.x in UK South | vLLM serving `DeepSeek-V4-Flash` on GPU VMs we rent |
| Cost shape | Pay per token, no idle cost | Pay per hour while the VMs run; V4-Flash needs roughly 175 GB of GPU memory (two 141 GB H200s at minimum, more for headroom) |
| Isolation | Shared service under the cloud provider's contract; data stays in region | Nobody else's traffic; matches the card's wording ("dedicated … under our contract") |
| Effort | Small: endpoint and an adapter if it is not OpenAI-compatible | Real: GPU quota, networking, patching, monitoring |
| Google Cloud | Google's managed DeepSeek endpoint was shut down on 21 Oct 2026 | Only route on GCP |

Not decided. Option A is the fast, cheap way to prove the tier end to end; option B is what the "private,
dedicated" claim on the card actually promises. If we ship A first, the card text must say "managed in a UK
region", not "dedicated".

## Decision (8 Dec 2026): managed, in a UK region, starting with AWS Bedrock London

Both candidates speak the OpenAI format the dispatcher already uses, so **no code change is needed for either**;
it is configuration only.

| | AWS Bedrock, London (`eu-west-2`) | Azure Foundry, UK South |
| --- | --- | --- |
| Base URL | `https://bedrock-runtime.eu-west-2.amazonaws.com/openai/v1` | `https://<resource>.openai.azure.com/openai/v1/` |
| Key | Amazon Bedrock API key (sent as a Bearer token) | Resource API key |
| DeepSeek in the UK region | DeepSeek V3.1 and V3.2 listed for London, "In-Region" supported; Geo and Global cross-region routing not supported for V3.1, so traffic stays in the UK | V3.1 listed for UK South; the newer V4 models are listed as `global-standard`, i.e. processed wherever Azure chooses |
| List price (V3.1, per 1M tokens, check on the day) | about $0.58 in / $1.68 out | about $1.23 in / $4.94 out |
| Unknowns to confirm | exact Bedrock model ID; whether V3.2 or V4 reach London before V3.1 is retired | which DeepSeek deployment type can be pinned to the UK |

**Pick: AWS London, V3.x in-region.** It is the only combination found where the model is documented as staying
in the UK, and it is cheaper. A typical 10-page document (about 10k tokens in, 1k out) costs well under a
penny at these list prices. Trade-off: V3.x is one generation behind V4, which only matters if summaries are
visibly worse (test with real documents). Azure `global-standard` is ruled out for client data.

**Use the in-region model ID only.** Do not use a Geo or Global cross-region inference profile: those route
outside the UK. The smoke test prints the model the endpoint reports.

### Setting up (first AWS account)

1. Create the AWS account under the company, turn on MFA for the root user, add a monthly **budget alert** (for example £25) before anything else.
2. In the console, switch to **Europe (London)** and open Amazon Bedrock, Model catalog. Find DeepSeek, enable access if asked, and note the exact **model ID**.
3. Create an **Amazon Bedrock API key** (short-term is safest; a long-term key only if you must) and keep it in a password manager. Do not paste it into chat, GitHub or the frontend.
4. Put these on the **Cloud Run backend (`legal-backend`)** environment/secrets only: `CLOUD_DEEPSEEK_BASE_URL`, `PRIVATE_LLM_ALLOWED_HOSTS=bedrock-runtime.eu-west-2.amazonaws.com`, `CLOUD_DEEPSEEK_API_KEY`, `CLOUD_DEEPSEEK_MODEL=<exact model ID>`. Leave `CLOUD_DEEPSEEK_ENABLED=false`.
5. From `backend/`, run `python ../scripts/check_private_llm.py`. All lines should say `OK`.
6. Test two or three real, redacted documents; compare quality with the Standard tier; then follow "Switching on" below.

## Controls required before switching on (either option)

1. **Region:** UK (London / UK South). Record it in `region` so it appears in the audit record.
2. **No egress:** the GPU or service has no outbound internet except what it needs; weights are copied in, not fetched at start-up.
3. **Pin the weights:** exact Hugging Face revision and file hashes, recorded here, verified on every rebuild.
4. **Auth and transport:** TLS in front; `CLOUD_DEEPSEEK_API_KEY` set; the endpoint is reachable only from the API server's address.
5. **No prompt logging** on the serving stack (vLLM request logs off), and no provider-side training or retention.
6. **Contract:** data-processing terms with the provider; add the provider to the sub-processor list.
7. **Red-team before launch:** run `tests/eval.py` prompts and a restoration round trip through the model; check it keeps `[PERSON 1]`-style placeholders intact and does not invent names.
8. **Client perception:** some firms ban DeepSeek models outright. Make the model name visible on the card and be ready to answer "why this model" (open weights, UK-hosted, no data leaves our control).

## Switching on (one change, one redeploy)

```
CLOUD_DEEPSEEK_BASE_URL=https://<our-endpoint>/v1
PRIVATE_LLM_ALLOWED_HOSTS=<our-endpoint-host>
CLOUD_DEEPSEEK_API_KEY=<secret>
CLOUD_DEEPSEEK_MODEL=<exact served model name>
CLOUD_DEEPSEEK_ENABLED=true
```

Check `GET /api/llm/options`: `cloud-deepseek` shows `enabled: true`, then send one test document through it and
confirm one audit record with `tier: "private"`.

**Rollback:** set `CLOUD_DEEPSEEK_ENABLED=false` and redeploy. The card greys out immediately; nothing else changes.

## Serving (option B, dedicated GPUs: only if managed is not enough)

Use the exact `vllm serve` command and parallelism flags from the model card of the pinned release, with the
API key flag set and request logging disabled. Smoke test from the API host: `GET /v1/models`, then a short
chat completion. Infrastructure-as-code (Terraform for the chosen cloud) is added once the option is chosen.
