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
| List a plugin in this repository | `plugins/<id>/` and `marketplace/plugins/<id>.json` |
| Update a plugin to a new commit | `rev` and `sha256` in its entry |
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

A listed plugin's code lives in this repository, under `plugins/<id>/`. The
marketplace installs only from here: an entry that names a third-party
repository is refused. To write one, start from
[`templates/`](templates/) (TypeScript or Luau).

Send the work as two pull requests:

1. Add the plugin under `plugins/<id>/`. CI runs the plugin's tests and the
   checks that apply to it. A maintainer merges it.
2. Add `marketplace/plugins/<id>.json` for the merged plugin. Its `source` is
   `https://github.com/openagentd/plugins.git` and its `path` is
   `plugins/<id>`. Get the fingerprint of the merged commit:

   ```bash
   agentd plugin check <folder>   # prints "sha256 (marketplace)"
   ```

   `rev` is the full commit id, `sha256` the fingerprint, and `min_app` is
   `4.0.0` or newer.
3. Run `make marketplace-check` and `make marketplace-plugins`. The second
   fetches the commit the way the app does, and compares the name and the
   fingerprint.

Give the plugin a name that says what it does, and that could not pass for
another plugin's. Only a plugin in this repository may name OpenAgentd as the
`author`; `make marketplace-check` refuses it for any other source.

### What a listing must meet

- **It works on its `min_app` release.** Install it on that version of
  OpenAgentd and use it. If `plugin.json` names app versions in
  `engines.openagentd`, `min_app` must be inside that range.
- **You show that it works.** In the pull request, give the OpenAgentd
  version and the operating system you tested on, the install command you
  used (`agentd plugin add <source> --rev <rev> --sha256 <sha256>`, so the
  files are the pinned ones), and what you did with each tool, provider or
  command it adds, with what came back: pasted output or a screenshot.
  Passing tests are welcome, but they do not replace this.
- **Its code is safe to read and test.** Maintainers read a plugin's code
  and never run it on their own machines; they run its tests only in CI or
  in a throwaway container. So every `package.json` pins exact versions
  (`1.2.3`) and has no install scripts (`preinstall`, `install`,
  `postinstall`, `prepare` and the like), workspaces, overrides, resolutions
  or trusted dependencies; `make marketplace-plugins` checks this at the pin.
  The tests, if any, need no network, no files outside the plugin's folder
  and no keys.
- **It asks only for what it uses.** Every permission, network host,
  environment variable, hook and MCP server has a use you can point to in the
  code.
- **No hidden data flow.** It sends data only where its description and its
  permissions say, and nothing about the user leaves the machine without the
  user knowing.
- **Readable code at the pin.** The pinned commit holds the source a reviewer
  can read: no minified or obfuscated code, and no code fetched at run time.
- **An owner and a licence.** This repository's licence covers the plugin, and
  someone answers its issues.
- **An honest name and description.** They say what the plugin does, and do
  not borrow another product's name.

### Themes and keybindings

A plugin can add colour themes and default keyboard shortcuts in
`plugin.json`, under `extensions["dev.openagentd"].contributes`. Both need
OpenAgentd 4.1.0, so the entry's `min_app` must be `4.1.0` or newer;
`make marketplace-plugins` refuses an older one.

```json
"contributes": {
  "commands": [{"id": "new-note", "title": "New note", "run": "newNote"}],
  "keybindings": [{"command": "new-note", "key": "Mod+Alt+N"}],
  "themes": [{"id": "paper", "path": "paper.json"}]
}
```

- A keybinding's `command` is the id of one of the plugin's `commands`. The
  `key` contains `Mod` (⌘ on macOS, Ctrl elsewhere) or `Ctrl`, so it never
  fires while someone types. Users can change it in Settings.
- A keybinding may not take copy, cut, paste, select all, undo, redo or quit
  (`C`, `X`, `V`, `A`, `Z`, `Shift+Z`, `Y`, `Q` with `Mod` or `Ctrl`); the app
  ignores it, and `make marketplace-plugins` warns.
- A theme's `path` is a `.json` file inside `dev.openagentd/`. It has a light
  and a dark set of colours, and optionally a background wash:

  ```json
  {"schema_version": 1, "name": "Paper",
   "light": {"--bg-page": "#fbf8f1", "--color-text": "#2b2b2b"},
   "dark": {"--bg-page": "#1d1c1a", "--color-text": "#ece8df"},
   "effects": {"wash": {"stops": [[251, 240, 220], [230, 236, 250]], "strength": 0.4}}}
  ```

  Only the app's public colour tokens may be set (the list is `TOKENS` in
  `appv3/crates/core/src/theme.rs` in the app repository); a token the theme
  leaves out keeps the app's own colour. Colours are hex, `rgb()` or `rgba()`.
  A wash has two to four `[r, g, b]` stops and a `strength` from 0.05 to 1.
  A theme is a file the app reads, not code: there is no API to set a theme
  from a plugin's code.
- Use the `appearance` category for a theme plugin and `keymaps` for a plugin
  that is mostly shortcuts.

## Update your plugin

Change `rev` and `sha256` in its entry, then rebuild and check as above. In the
pull request, say what changed since the last commit. Reviewers read the
changes between the two commits, so an update from the plugin's own author is
the quickest to review.

### How automatic updates work

When an entry moves to a new pin, the app compares what the plugin asks for
at the new pin with what the installed copy asks for. It asks for more when
the new pin has:

- a wider permission: a new network host or any network, a listening port, a
  folder, a command, an environment variable, more workspace access, or a
  provider's credentials;
- a new or changed MCP server (its command, arguments, environment names,
  folder, address or headers);
- new files for a plugin that runs a local (stdio) MCP server: that server
  runs outside the sandbox with the user's rights, so any change to the
  plugin's files asks;
- a panel or a settings page that reaches a new origin (its `csp`
  `connectDomains` or `resourceDomains`);
- code (`dev.openagentd/plugin.ts`, `.js` or `.luau`) where there was none.

If it asks for none of these, installed copies update to it by themselves. If
it does, the app shows the user what is new and updates only after the user
approves.

Hooks, host APIs, tools, dependencies and changes to existing code do not
make the app ask. A reviewer reads them in the change itself.
A plugin installed from a git URL or a folder is never updated automatically.

The pull request summary lists, for an update, what makes the app ask, and
separately the hooks, host APIs and dependencies it installs without asking.

## Change a first-party plugin

Edit `plugins/<name>/`, then run `make test` and `make typecheck`. The
coding-agent plugins share `shared/runner.mjs`: edit it there and run
`make sync`.

Leave the plugin's entry alone. A pin has to name a commit on `main`, so a
maintainer re-pins the plugin after your change is merged, with
`make pin PLUGIN=<id>`.

### The first-party gate

A pull request that changes `plugins/<name>/` runs a stricter check
(`.github/workflows/first-party.yml`), because these plugins ship under
OpenAgentd's name:

- The plugin's reach may not widen: nothing that makes the app ask before an
  update (see above), and no new hook or dependency. A maintainer can allow
  one by adding the `capability-change` label, after reading why it is
  needed. Say why in the pull request. Hooks are found by their names in the
  code, so this is a best effort: a hook whose name is built at run time is
  not seen, and the reviewer still reads the code.
- Every `package.json` in the plugin pins its dependencies to exact versions
  (`1.2.3`, not `^1.2.3`) and has no install scripts (`preinstall`,
  `install`, `postinstall`, `prepare` and the like), `workspaces`,
  `overrides`, `resolutions` or `trustedDependencies`. This is checked on the
  whole plugin, so a `package.json` that breaks it fails every pull request
  that touches the plugin until it is fixed.
- No minified, vendored or compiled files: nothing under `node_modules/`,
  `vendor/` or `third_party/`, no `*.min.js`, no `.wasm` or native library,
  no code line over 1000 characters outside string literals, and no script
  whose lines average over 200 characters. Any other binary file is listed for
  the reviewer to check by hand.
- A change to the plugin's code comes with an added or changed test file
  (`*.test.*`).

Run it locally against `main` with
`bun marketplace/tool/main.ts first-party --base main`. It reads committed
files only: commit your change first.

## Review

Pull requests from forks run CI with read-only access and no secrets. A
maintainer reviews every one before it is merged. For each changed entry,
the run's summary lists what it points at and, for a plugin, what its files
at the pinned commit add and ask for, what widens since the previous pin, and
whether you own the plugin's repository.

Your evidence that the plugin works helps the review; it does not replace it.
A maintainer still reads the code at the pin, and for an update the whole
change since the previous pin, even when it asks for nothing new.
The reviewer reads:

- a connector: the address belongs to the service it names;
- a plugin: its code at the pinned commit, what it asks for (permissions,
  environment variables, network hosts, page origins), and the hooks, host
  APIs and dependencies the app installs without asking;
- the name, the description and the category, for what a user sees in the app.

Pull requests are squash-merged. `main` is never rewritten, because the pins
name commits on it.

To remove a broken entry, open an issue. To report a plugin that is
malicious, use [SECURITY.md](SECURITY.md).

## License

What you contribute to this repository is released under its
[MIT license](LICENSE). You keep the copyright on what you wrote.

Please follow the [Code of Conduct](CODE_OF_CONDUCT.md).
