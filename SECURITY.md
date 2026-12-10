# Security Policy

## Reporting a vulnerability

Report it privately through GitHub's private vulnerability reporting:
[open a report](https://github.com/openagentd/plugins/security/advisories/new).
Do **not** open a public issue for it.

Report here:

- a plugin in the marketplace that is malicious, or does more than its summary
  says (reads files, sends data, runs programs);
- a connector entry whose address does not belong to the service it names;
- a vulnerability in a first-party plugin under `plugins/`;
- a way past the marketplace checks (`marketplace/tool/`, CI), for example an
  entry that installs other files than the ones it pins.

Please include the entry's `id` or the plugin's name, the commit it is pinned
to, and what you saw.

A vulnerability in the app itself (the server, the desktop or mobile app,
`agentd plugin add`) goes to the
[app repository's security policy](https://github.com/lthoangg/openagentd/security/policy).

## What happens next

We aim to acknowledge reports within 48 hours. A malicious entry is removed
from the marketplace first; apps stop listing it within about 20 minutes.
Copies people already installed stay until they remove them, so the advisory
names the plugin and the commit, and how to remove it
(`agentd plugin remove <name>`).

## How the marketplace limits the risk

- Every plugin entry pins one commit and the fingerprint of its files; the app
  refuses any other files.
- Before it installs, the app shows the user what the plugin adds: skills, MCP
  servers and their commands, permissions and tools.
- CI fetches each plugin at its commit and compares its name and fingerprint;
  a maintainer reads the code before an entry is merged.

A plugin can still do anything its permissions allow, and its MCP servers run
unsandboxed. Install only plugins you trust.
