.PHONY: sync check test typecheck try marketplace marketplace-check marketplace-plugins marketplace-connect pin

# Copy shared/runner.mjs into each coding-agent plugin.
sync:
	node scripts/sync.mjs

# Fails when a copy differs from its source.
check:
	node scripts/sync.mjs --check

test: check
	node --test "shared/*.test.mjs" "plugins/*/test/*.test.mjs"
	cd plugins/media-generation && bun test
	cd plugins/secret-scrubber && bun test
	cd marketplace && bun test

# The marketplace lists (see Marketplace in README.md): build marketplace/dist/ from the entries, to look at.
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

# Run plugins on a local OpenAgentd build with your sign-ins: make try AGENTD=<path> PLUGINS="media-generation secret-scrubber" MODELS="<provider:model>"
try:
	node scripts/try-local.mjs --agentd $(AGENTD) $(foreach p,$(PLUGINS),--plugin $(p)) $(foreach m,$(MODELS),--model $(m))
