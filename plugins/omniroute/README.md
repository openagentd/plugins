# OmniRoute (community)

Makes an [OmniRoute](https://github.com/cheaper-inference/OmniRoute) gateway, on a remote server or on
the same machine as OpenAgentd, a provider. This is a community plugin, not one from the OmniRoute
project. OmniRoute puts one OpenAI- and Anthropic-compatible endpoint in front of your
providers, with its own routing, fallback and combos; this plugin puts its whole catalogue in
the model picker, with the prices and context windows OmniRoute knows, and adds the things the
gateway can do that a chat model cannot.

| What it adds | |
|---|---|
| Provider `omniroute` | Every model the key can reach, as `omniroute:<model id>` |
| `omniroute_models` | The catalogue: owner, context window, $/1M in and out, wire format |
| `omniroute_search` | Web search through OmniRoute's search providers, costing no model tokens |
| `omniroute_fetch` | Page extraction (Firecrawl, Jina Reader, Tavily Extract…) |
| `omniroute_usage` | This key's spend and its providers' remaining quotas |
| `omniroute_sync_registry` | `model_registry.yaml` text for models models.dev has never heard of |

## Install

Once it is listed in the Marketplace, open **Settings → Plugins** in OpenAgentd and choose
**Add** next to the OmniRoute community plugin, or install it by name:

```bash
agentd plugin add omniroute
```

Then under **Settings → Models → OmniRoute (community)** fill in:

- **Gateway URL** — your gateway's address, such as `https://gateway.example.com`; `http://localhost:20128` if left empty. A trailing `/` or `/v1` is fine. Use `https` for a remote gateway: over `http` the API key crosses the network unencrypted.
- **API key** — made in the OmniRoute dashboard under **API Keys**.

Press **Refresh** next to the model list to fetch the catalogue, and pick a model.

It needs an OmniRoute server that OpenAgentd can reach (`npm install -g omniroute`, then `omniroute`).

## Permissions

`net: true` — the Gateway URL is whatever you enter after installing, so the manifest cannot name its host. The plugin's requests (the catalogue, search, page fetch, usage and the `omniroute_sync_registry` probes) go to that URL only, with your OmniRoute key. No files, no commands, no environment, no workspace, and no access to any other provider's credentials.

## Two wire formats

OmniRoute translates between formats, but a model answers most faithfully on its own, so
the plugin picks per model:

- **Claude-family ids** (`cc/…`, `claude/…`, `anthropic/…`) go out as Anthropic Messages,
  reusing OpenAgentd's own Anthropic provider — streaming, thinking blocks and prompt
  caching included.
- **Everything else** goes out as OpenAI Chat Completions, which is what the other
  upstreams behind OmniRoute speak natively.

Override it per model under **Settings → Plugins → omniroute**: `wire` forces one format
for everything, and `wire_overrides` takes `<glob>=anthropic|openai` entries such as
`cc/opus*=openai, my-pool=anthropic`.

## Scoping the catalogue

OmniRoute's default listing emits **two ids per model** (`cc/x` and `claude/x`). The plugin
asks for `?prefix=alias`, one id each, and narrows further from the settings page:

| Setting | Does |
|---|---|
| `model_allow` / `model_deny` | Globs, e.g. `cc/*, codex/*` and `*-low` |
| `catalog_kind` | `chat` by default; `embedding`, `image`, … or `all` |
| `catalog_capabilities` | `tool_calling, vision` — the model must have all of them |
| `catalog_min_context` | Smallest context window, in tokens |
| `catalog_prefix` | `alias`, `canonical` or OmniRoute's `dual` |

The key's own `catalogScope` and `allowedModels` in OmniRoute apply first, server-side, so
a restricted key stays restricted whatever the settings say.

## Prices and context windows

OpenAgentd needs a model's context window to summarise at the right moment, and its price to
report cost. The plugin fills both in two ways:

1. **Automatically**, by telling OpenAgentd which model is behind each id —
   `omniroute:cc/claude-sonnet-4-6` → `anthropic:claude-sonnet-4-6` — so the metadata it
   already has from models.dev is reused. No configuration, no permission. OpenAgentd reads
   that alias map when it loads the plugin, so on a fresh install it is filled from the
   cached catalogue: after the first catalogue fetch, reload the plugin (or restart
   OpenAgentd) for those aliases to apply. Pricing and thinking levels also use the live
   catalogue per request through `costModelId`, so they work right after the fetch. The
   context window used for summarisation comes from the alias map, so it waits for that
   reload or for an overlay entry.
2. **`omniroute_sync_registry`**, for what is left: combos, custom nodes and models
   models.dev has never heard of. It reads prices from the catalogue, optionally probes
   context windows, and returns `model_registry.yaml` text for you (or the agent) to merge
   into `~/.config/openagentd/model_registry.yaml`. The plugin deliberately cannot write
   there: that folder also holds the agent definitions.

The catalogue refreshes itself every `catalog_refresh_hours` (12 by default, `0` to turn it
off) in the background, so new models appear without being asked for.

## Develop

The plugin lives in `plugins/omniroute/` of
[openagentd/plugins](https://github.com/openagentd/plugins): its source is `dev.openagentd/`,
its tests `test/`, and `plugin.json` is the manifest. From the repository root:

```bash
(cd plugins/omniroute && bun test)   # every pure module against fixtures, and plugin.ts
make typecheck                       # types: types/openagentd.d.ts
agentd plugin check plugins/omniroute   # manifest, permissions, tools, provider
```

`dev.openagentd/` splits the parts that need the host from the parts that do not:
`catalog.ts`, `registry.ts`, `openai.ts`, `wire.ts` and `usage.ts` import nothing from
`openagentd`; `plugin.ts` wires them to `fetch`, `credentialStore`, `settings()` and the
bundle's data folder. Its tests mock `openagentd`.
