# secret-scrubber

Redacts credentials from every tool result before the model sees it. OpenAgentd
already masks the keys it stores; this catches what it cannot know: keys a
command prints, tokens in files, passwords in URLs and `password=` assignments,
private keys, AWS keys, JWTs, and the values of sensitive environment variables.
Matches become `[REDACTED]`; the log records only how many.

This is the folder-plugin (plugin API 2) version of the single-file
`secret_scrubber.ts`, with the same detectors.

## Install

In OpenAgentd, open **Settings → Plugins** and choose **Add** next to
Secret scrubber in the Marketplace. The agent installs the exact version the
marketplace lists, and shows you what the plugin adds before it installs.

From a terminal, the same version by its marketplace name:

```bash
agentd plugin add secret-scrubber
```

## Move from the single file

1. Install the plugin (above).
2. Rename `<config>/plugins/secret_scrubber.ts` to `secret_scrubber.ts.old`.
3. Restart OpenAgentd.

## Environment variables

A folder plugin reads only the variables its `plugin.json` lists, so the old
"every variable whose name looks secret" became an explicit list of common ones
(`OPENAI_API_KEY`, `GITHUB_TOKEN`, `AWS_SECRET_ACCESS_KEY`, …). Add a name to
`permissions.env` to have its value redacted wherever it appears. The shape
detectors work without it.
