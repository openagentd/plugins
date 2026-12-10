# Contributing

This repository holds the first-party OpenAgentd plugins and the marketplace:
the connectors and plugins listed in **Settings** in the app and on
[marketplace.openagentd.dev](https://marketplace.openagentd.dev). Every change
arrives as a pull request.

Bugs in the app itself belong in the
[app repository](https://github.com/lthoangg/openagentd/issues). Security
problems are reported privately: see [SECURITY.md](SECURITY.md).

## What you can send

| Change | Files |
|---|---|
| Add a connector (a remote MCP server) | `marketplace/connectors/<id>.json` |
| List your own plugin, hosted in your repository | `marketplace/plugins/<id>.json` |
| Update your plugin to a new commit | `rev` and `sha256` in its entry |
| Fix or improve a first-party plugin | `plugins/<name>/` |
| Fix the marketplace tool, the docs or CI | `marketplace/tool/`, `*.md`, `.github/` |

One entry or one change per pull request. The fields of an entry and their
limits are in the README, under [Marketplace](README.md#marketplace).

## Set up

You need [Bun](https://bun.sh) 1.4.0, Node.js 18 or newer, and git. To make a
plugin's fingerprint you also need OpenAgentd 4.0.0 or newer (`agentd`).

```bash
make test                 # every plugin's tests and the marketplace tool's
make marketplace-check    # every entry rule
```

## Add a connector

1. Add `marketplace/connectors/<id>.json`. Use the address the service
   publishes for its MCP server, not a proxy of your own.
2. Run `make marketplace-check` and `make marketplace-connect`. The second
   test-connects every connector: `none` must answer, and `oauth` must ask for
   sign-in and offer automatic client registration.

## List your plugin

Your plugin stays in your repository, under your license. The entry pins one
commit of it, and the app installs exactly those files.
To write one, start from [`templates/`](templates/) (TypeScript or Luau).

1. Push the plugin to a public `https` git repository, on its main branch, so
   the commit stays fetchable.
2. Check it and get its fingerprint at that commit:

   ```bash
   agentd plugin check <folder>   # prints "sha256 (marketplace)"
   ```

3. Add `marketplace/plugins/<id>.json`. The `id` must equal the `name` in your
   `plugin.json`. `rev` is the full commit id, `sha256` the fingerprint, and
   `min_app` is `4.0.0` or newer.
4. Run `make marketplace-check` and `make marketplace-plugins`. The second
   fetches your commit the way the app does, and compares the name and the
   fingerprint.

Give the plugin a name that says what it does, and that could not pass for
another plugin's. Only OpenAgentd's own repositories may name OpenAgentd as
the `author`; `make marketplace-check` refuses it for any other source.

## Update your plugin

Change `rev` and `sha256` in its entry, then rebuild and check as above. In the
pull request, say what changed since the last commit. Reviewers read the
changes between the two commits, so an update from the plugin's own author is
the quickest to review.

## Change a first-party plugin

Edit `plugins/<name>/`, then run `make test` and `make typecheck`. The
coding-agent plugins share `shared/runner.mjs`: edit it there and run
`make sync`.

Leave the plugin's entry alone. A pin has to name a commit on `main`, so a
maintainer re-pins the plugin after your change is merged, with
`make pin PLUGIN=<id>`.

## Review

Pull requests from forks run CI with read-only access and no secrets. A
maintainer reviews every one before it is merged. For each changed entry,
the run's summary lists what it points at and, for a plugin, what its files
at the pinned commit ask for, and whether you own the plugin's repository.
The reviewer reads:

- a connector: the address belongs to the service it names;
- a plugin: its code at the pinned commit, and what it asks for (permissions,
  environment variables, network hosts, hooks);
- the name, the description and the category, for what a user sees in the app.

Pull requests are squash-merged. `main` is never rewritten, because the pins
name commits on it.

To remove a broken entry, open an issue. To report a plugin that is
malicious, use [SECURITY.md](SECURITY.md).

## License

What you contribute to this repository is released under its
[MIT license](LICENSE). You keep the copyright on what you wrote.

Please follow the [Code of Conduct](CODE_OF_CONDUCT.md).
