# OpenAgentd plugins

First-party plugins for [OpenAgentd](https://github.com/lthoangg/openagentd), one folder per plugin.

| Plugin | What it adds |
|---|---|
| [`media`](media/) | Image and video generation: OpenAI Images, ChatGPT (Codex) images, Gemini images and Veo video |
| [`claude-code`](claude-code/) | Hand coding tasks to the Claude Code CLI (`claude`) as a background command |
| [`codex`](codex/) | Hand coding tasks to the Codex CLI (`codex`) as a background command |
| [`antigravity`](antigravity/) | Hand coding tasks to the Antigravity CLI (`agy`) as a background command |
| [`secret-scrubber`](secret-scrubber/) | Redacts credentials from tool results before the model sees them |

Install one from a clone:

```bash
agentd plugin add ./media
```

or, once this repository is published, from its URL with `--path media`.

## Develop

```bash
make test   # every plugin's tests; fails when a copy of shared/runner.mjs is stale
make typecheck  # plugin code against the plugin API (types/openagentd.d.ts)
make sync   # copy shared/runner.mjs into claude-code, codex and antigravity
```

Before a release, try plugins on a local OpenAgentd build with your real sign-ins.
`scripts/try-local.mjs` starts a server from that build with your configuration
but its own data folder and only the plugins under test, then checks that each
plugin runs, that each provider lists models and usage, and runs one turn per
model (with `secret-scrubber`, a turn that prints a fake key, which must not reach
the model). Your app's sessions and installed plugins are not touched.

```bash
make try AGENTD=../openagentd/appv3/target/debug/agentd \
  PLUGINS="media secret-scrubber" \
  MODELS="openai:gpt-5-mini"
```

`shared/openagentd-stub.ts` stands in for the `openagentd` module in `bun test`.

The coding-agent plugins share `shared/runner.mjs`, which starts the CLI, prints
progress lines and the answer footer, and passes a stop on to the CLI. Each plugin
carries a copy, so it installs on its own. Edit the source, then run `make sync`.
