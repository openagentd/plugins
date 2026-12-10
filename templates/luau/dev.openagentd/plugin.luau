--!strict
-- A starting point for a plugin in Luau: one tool the agent can call, and one
-- hook that runs after every tool call. It asks for no permissions; add the
-- ones it needs under extensions["dev.openagentd"].permissions.

local oad = require("@openagentd")

local countWords = oad.defineTool({
	name = "count_words",
	description = "Count the words in a piece of text.",
	readOnly = true,
	input = {
		type = "object",
		properties = {
			text = { type = "string", description = "The text to count the words of." },
		},
		required = { "text" },
	},
	run = function(args)
		local count = 0
		for _ in string.gmatch(tostring(args.text or ""), "%S+") do
			count += 1
		end
		return `{count} words`
	end,
})

return {
	tools = { countWords },
	hooks = {
		["tool.after"] = function(input: oad.ToolInput, state: { output: string })
			oad.log.debug(`{input.tool} returned {#state.output} characters`)
		end,
	},
}
