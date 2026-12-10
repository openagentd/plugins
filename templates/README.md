# Templates

Two starting points for a plugin, each with one tool the agent can call and
one hook that runs after every tool call. They ask for no permissions.

| Folder | Language | Entry file |
|---|---|---|
| [`typescript/`](typescript/) | TypeScript (or JavaScript) | `dev.openagentd/plugin.ts` |
| [`luau/`](luau/) | [Luau](https://luau.org) | `dev.openagentd/plugin.luau` |

Both run inside OpenAgentd with the same host API. TypeScript checks against
`types/openagentd.d.ts` with `make typecheck`, and Luau against
`types/openagentd.luau` with `make luau-check`.

To start one:

1. Copy the folder and rename it, and change `name` in its `plugin.json`.
2. Run `agentd plugin check <folder>`: it lists what the plugin adds and prints
   its fingerprint.
3. Try it with `agentd plugin add ./<folder>`.

The templates are not in the marketplace.
