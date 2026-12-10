# media-generation

Image and video generation for OpenAgentd agents, as a plugin. It adds two
tools, `generate_image` and `generate_video`, which save their result in the
workspace of the session that calls them, and a `media` skill that tells the
agent how to use them.

| Tool | Providers |
|---|---|
| `generate_image` (create, or edit 1–16 workspace images) | `openai` (OpenAI Images, API key), `codex` (ChatGPT Plus/Pro sign-in), `googlegenai` (Gemini, API key) |
| `generate_video` (text, first frame, first + last frame, reference images, extend) | `googlegenai` (Veo, API key) |

## Install

In OpenAgentd, open **Settings → Plugins** and choose **Add** next to
Media generation in the Marketplace. The agent installs the exact version the
marketplace lists, and shows you what the plugin adds before it installs.

From a terminal, the same version by its marketplace name:

```bash
agentd plugin add media-generation
```

The summary asks for:

- **net**: the OpenAI, ChatGPT and Google API hosts (and Google's download hosts for Veo clips).
- **workspace: write**: to read input images from, and save results into, the calling session's workspace.
- **credentials: openai, codex, googlegenai**: the keys and ChatGPT sign-in you already saved under Settings → Models. Nothing is stored by the plugin.

Then pick the models under **Settings → Plugins → media-generation**
(`provider:name`, e.g. `openai:gpt-image-1`, `codex:gpt-5.4`,
`googlegenai:gemini-3.1-flash-image-preview`, `googlegenai:veo-3.1-generate-preview`).

Agents call the tools through the `mcp` tool with `server: "media-generation"`.

## Requirements

OpenAgentd with plugin API 2 and the `workspace` and `credentials`
permissions (the release that removed the built-in `generate_image` /
`generate_video`). An existing `multimodal.yaml` is not read; set the models
in the plugin's settings.

## Develop

```bash
bun test                         # backends against a fake fetch
agentd plugin check .            # manifest, permissions, tools
```

`dev.openagentd/backends.ts` holds the provider code with no `openagentd`
import, so the tests run it directly; `dev.openagentd/plugin.ts` wires it to the
host's `fetch`, `credentials.get`, `settings()` and the tool's `ctx.files`.
