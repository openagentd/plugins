.PHONY: sync check test typecheck try

# Copy shared/runner.mjs into each coding-agent plugin.
sync:
	node scripts/sync.mjs

# Fails when a copy differs from its source.
check:
	node scripts/sync.mjs --check

test: check
	node --test "shared/*.test.mjs" "*/test/*.test.mjs"
	cd media && bun test
	cd secret-scrubber && bun test

# Plugin code against the OpenAgentd plugin API (types/openagentd.d.ts, copied from appv3/crates/jsplugin).
typecheck:
	tsc -p .

# Run plugins on a local OpenAgentd build with your sign-ins: make try AGENTD=<path> PLUGINS="media secret-scrubber" MODELS="<provider:model>"
try:
	node scripts/try-local.mjs --agentd $(AGENTD) $(foreach p,$(PLUGINS),--plugin $(p)) $(foreach m,$(MODELS),--model $(m))
