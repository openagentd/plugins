# OpenAgentd plugins

First-party plugins for [OpenAgentd](https://github.com/lthoangg/openagentd), one folder per plugin
under `plugins/`.

| Plugin | What it adds |
|---|---|
| [`media-generation`](plugins/media-generation/) | Image and video generation: OpenAI Images, ChatGPT (Codex) images, Gemini images and Veo video |
| [`claude-code`](plugins/claude-code/) | Hand coding tasks to the Claude Code CLI (`claude`) as a background command |
| [`codex`](plugins/codex/) | Hand coding tasks to the Codex CLI (`codex`) as a background command |
| [`antigravity`](plugins/antigravity/) | Hand coding tasks to the Antigravity CLI (`agy`) as a background command |
| [`secret-scrubber`](plugins/secret-scrubber/) | Redacts credentials from tool results before the model sees them |
| [`office`](plugins/office/) | Read, summarise and create local XLSX, CSV, DOCX and PPTX files, fill Word and PowerPoint templates and draft quotations |

For Office, follow the [local setup](plugins/office/README.md#install) and the
[quotation demo](plugins/office/REFERENCE.md#quotation-demo).

Install a published plugin from the Marketplace in OpenAgentd (**Settings → Plugins**), or
from a terminal by its marketplace name, which installs the same version:

```bash
agentd plugin add media-generation
```

From a clone, `agentd plugin add ./plugins/media-generation` installs your working copy,
and `agentd plugin add https://github.com/openagentd/plugins.git --path plugins/media-generation`
installs the latest `main`.

## Marketplace

This repository is the source of the OpenAgentd marketplace: the ready-made
connectors and the plugins listed in Settings in the app and on
[marketplace.openagentd.dev](https://marketplace.openagentd.dev), whose API is at
`/api/v1`.
Add or change an entry with a pull request: [CONTRIBUTING.md](CONTRIBUTING.md)
has the steps.

- `marketplace/connectors/<id>.json`: one connector (a remote MCP server).
- `marketplace/plugins/<id>.json`: one plugin, pinned to a commit.
- `marketplace/order.json`: the order the app shows them in. The ids it names
  come first; any other entry follows, sorted by id, so a new entry needs no
  change here.
- The two lists the site serves are built from the entries. After the checks
  pass on `main`, CI publishes them to the `dist` branch, which the site reads.
  `make marketplace` builds them into `marketplace/dist/` to look at; that
  folder is not committed.

### A connector

```json
{"id": "notion", "name": "Notion", "category": "work",
 "description": "Pages and databases in your workspace.",
 "example": "Write today's release notes into the Changelog page.",
 "url": "https://mcp.notion.com/mcp", "auth": "oauth",
 "icon": {"path": "M…", "view_box": "0 0 24 24"}}
```

- `id`: lowercase letters, digits and `-`, starting with a letter, at most 40
  characters. The file is named `<id>.json`.
- `name` (at most 60 characters) and `description` (at most 300) are required.
  `example` (at most 160) and `category` (at most 30) are optional.
- `url`: `https`, with no user name or password in it.
- `auth`: `none` (the server answers without signing in), `oauth` (it asks for
  sign-in and offers automatic client registration), or a key:
  `{"header": "Authorization", "template": "Bearer {key}", "key_url": "https://…", "key_label": "API key"}`.
- `previous_urls`: optional, earlier `https` addresses of the same server.
- `icon`: optional, one SVG path (commands and numbers only, at most 4096
  characters) and a `view_box` of four numbers.
- `min_app`: optional, the oldest app version that shows it, like `4.0.0`.

### A plugin

```json
{"id": "secret-scrubber", "name": "Secret scrubber",
 "description": "Redacts credentials from tool results before the model sees them.",
 "category": "security", "author": "OpenAgentd",
 "homepage": "https://github.com/openagentd/plugins/tree/main/plugins/secret-scrubber",
 "source": "https://github.com/openagentd/plugins.git", "path": "plugins/secret-scrubber",
 "rev": "<full commit id>", "sha256": "<fingerprint>", "min_app": "4.0.0"}
```

- `id`: the connector id rule, and equal to the `name` in the plugin's
  `plugin.json`.
- `name`: plain words only (letters, digits, spaces and `-` `.` `'` `&` `+`), at
  most 60 characters. It goes into the chat message the app drafts for Add.
- `description` (at most 300 characters) is required. `category` (at most 30),
  `author` (at most 60), `homepage` (`https`) and `min_app` are optional.
  An `author` that names OpenAgentd, however it is spelled, needs a `source`
  under `https://github.com/openagentd/`. A `homepage` is the `source`
  repository or a page inside it, so it shows the code the app installs.
- `source`: `https://github.com/openagentd/plugins.git`. A listed plugin's
  code lives in this repository; another repository is refused.
- `path`: the plugin's folder under `plugins/`, such as
  `plugins/secret-scrubber`. Relative, with no empty, `.` or `..` parts.
- `rev`: the full commit id (40 or 64 lowercase hex). Pin a commit already on
  the source's main branch, so it stays fetchable.
- `sha256`: the plugin's fingerprint (`agentd-plugin-tree-v1`) at that commit.
  `agentd plugin check <folder>` prints it as `sha256 (marketplace)`.
- `min_app`: the oldest app version that shows the plugin. When `plugin.json`
  names app versions in `extensions["dev.openagentd"].engines.openagentd`
  (like `">=4.1.0 <5"`), `min_app` is required and must be inside that range.
  A plugin that uses `contributes.keybindings` or `contributes.themes` needs
  `min_app` 4.1.0 or newer (the table is `FEATURE_SINCE` in
  `marketplace/tool/versions.ts`). `make marketplace-plugins` checks both.

The app installs a plugin with
`agentd plugin add <source> --path <path> --rev <rev> --sha256 <sha256>`, which
refuses any other files, and shows the user what the plugin adds first.

The built plugins list gives each entry one more field, `adds`, which the
build reads from the plugin's files at its pin (never write it in an entry):

```json
"adds": {"commands": 0, "panels": 0, "statusItems": 0, "keybindings": 0,
         "themes": 0, "tools": 2, "skills": 1, "mcpServers": 0,
         "settings": true, "permissions": ["credentials", "net", "workspace"]}
```

- The numbers count what `plugin.json` contributes, the tools its code
  defines, its skill folders and the servers in its `mcp.json`. Tools are
  found by pattern in the code, so read the number as a guide.
- `settings`: whether it has a settings page.
- `permissions`: the names of the permissions `plugin.json` asks for, without
  their values; the app shows the values before it installs.

### Checks

```bash
make marketplace          # build marketplace/dist/ from the entries, to look at (fetches each plugin for `adds`)
make marketplace-check    # every rule above
make marketplace-plugins  # fetch each plugin at its rev; its manifest name and fingerprint must match
make marketplace-connect  # test-connect each connector, as its auth says it behaves
```

Pull requests run the last three (the connector test only when a connector changed),
and summarize each changed entry for the reviewer. A pull request that changes
a first-party plugin also runs the first-party gate (see CONTRIBUTING.md).
Every Monday the last two run again on their own (`.github/workflows/weekly.yml`),
and a failure opens an issue.
An id is used once, and `order.json` names only ids that have an entry, each once.

## Develop

A new plugin can start from [`templates/`](templates/): one tool and one hook,
in TypeScript or in Luau.

```bash
make test   # every plugin's tests; fails when a copy of shared/runner.mjs is stale
make typecheck   # TypeScript plugin code against the plugin API (types/openagentd.d.ts)
make luau-check  # Luau plugin code against it (types/openagentd.luau; needs luau-analyze)
make types APP=../openagentd  # copy both type files from an OpenAgentd checkout
make sync   # copy shared/runner.mjs into claude-code, codex and antigravity
make pin PLUGIN=<id>  # point a first-party plugin's entry at HEAD, after its change is committed
```

Before a release, try plugins on a local OpenAgentd build with your real sign-ins.
`scripts/try-local.mjs` starts a server from that build with your configuration
but its own data folder and only the plugins under test, then checks that each
plugin runs, that each provider lists models and usage, and runs one turn per
model (with `secret-scrubber`, a turn that prints a fake key, which must not reach
the model). Your app's sessions and installed plugins are not touched.

```bash
make try AGENTD=../openagentd/appv3/target/debug/agentd \
  PLUGINS="media-generation secret-scrubber" \
  MODELS="openai:gpt-5-mini"
```

`shared/openagentd-stub.ts` stands in for the `openagentd` module in `bun test`.

The coding-agent plugins share `shared/runner.mjs`, which starts the CLI, prints
progress lines and the answer footer, and passes a stop on to the CLI. Each plugin
carries a copy, so it installs on its own. Edit the source, then run `make sync`.
