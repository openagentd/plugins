.PHONY: sync check test typecheck luau-check types try marketplace marketplace-check marketplace-plugins marketplace-connect pin

# Copy shared/runner.mjs into each coding-agent plugin.
sync:
	node scripts/sync.mjs

# Fails when a copy differs from its source.
check:
	node scripts/sync.mjs --check

test: check
	node --test "shared/*.test.mjs" "plugins/*/test/*.test.mjs"
	cd plugins/media-generation && bun test
	cd plugins/omniroute && bun test
	cd plugins/secret-scrubber && bun test
	cd marketplace && bun test

# The marketplace lists (see Marketplace in README.md): build marketplace/dist/ from the entries, to look at.
# Fetches each plugin at its rev to read what it adds.
marketplace:
	bun marketplace/tool/main.ts build

# Every entry rule that needs no network.
marketplace-check:
	bun marketplace/tool/main.ts check

# Fetch each plugin's source at its rev; the manifest name and the fingerprint must match.
marketplace-plugins:
	bun marketplace/tool/main.ts plugins

# Test-connect every connector over the network.
marketplace-connect:
	bun marketplace/tool/main.ts connect

# Point a first-party plugin's entry at HEAD, after its change is committed: make pin PLUGIN=<id>
pin:
	bun marketplace/tool/main.ts pin $(PLUGIN)

# Plugin code against the OpenAgentd plugin API (types/openagentd.d.ts, copied from appv3/crates/jsplugin).
typecheck:
	tsc -p .

# Luau plugin code against the same API (types/openagentd.luau; needs luau-analyze from https://github.com/luau-lang/luau/releases).
luau-check:
	luau-analyze $(wildcard templates/*/dev.openagentd/*.luau plugins/*/dev.openagentd/*.luau)

# Copy the plugin API types from an OpenAgentd checkout: make types APP=../openagentd
# openagentd.luau is the app's openagentd.d.luau plus a return line, so `require("@openagentd")` resolves (.luaurc).
APP ?= ../openagentd
types:
	cp $(APP)/appv3/crates/jsplugin/openagentd.d.ts types/openagentd.d.ts
	{ cat $(APP)/appv3/crates/luauplugin/openagentd.d.luau; printf '\nreturn (nil :: any) :: OpenAgentd\n'; } > types/openagentd.luau

# Run plugins on a local OpenAgentd build with your sign-ins: make try AGENTD=<path> PLUGINS="media-generation secret-scrubber" MODELS="<provider:model>"
try:
	node scripts/try-local.mjs --agentd $(AGENTD) $(foreach p,$(PLUGINS),--plugin $(p)) $(foreach m,$(MODELS),--model $(m))
