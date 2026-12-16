<!-- Please follow the Code of Conduct. The steps for each kind of change are in CONTRIBUTING.md. -->

## What

<!-- One entry or one change. For a plugin entry or an update, link the plugin's source at the pinned commit. -->

- [ ] A connector
- [ ] A plugin entry (new)
- [ ] A plugin update (`rev` and `sha256`)
- [ ] A change to a first-party plugin
- [ ] The marketplace tool, the docs or CI

## Why

<!-- For an update: what changed since the previous commit. -->

## For a plugin entry or update

- Host APIs used: <!-- e.g. fetch, settings, log; "none" for a skills-only plugin -->
- Network hosts: <!-- every host it connects to, and why; "none" if it connects to none -->

## Checked

- [ ] `make marketplace-check` passes
- [ ] For a plugin entry: `make marketplace-plugins` passes, and the `id` equals the `name` in its `plugin.json`
- [ ] For a connector: `make marketplace-connect` passes, and the address is the service's own
- [ ] For a first-party plugin: `make test` and `make typecheck` pass, and its entry is left for a maintainer to re-pin
- [ ] No keys, tokens or personal data in the change
