// A starting point for a plugin in TypeScript: one tool the agent can call,
// and one hook that runs after every tool call. It asks for no permissions;
// add the ones it needs under extensions["dev.openagentd"].permissions.

import { defineTool, log, type Plugin } from "openagentd";

const countWords = defineTool<{ text: string }>({
  name: "count_words",
  description: "Count the words in a piece of text.",
  readOnly: true,
  input: {
    type: "object",
    properties: { text: { type: "string", description: "The text to count the words of." } },
    required: ["text"],
  },
  run: ({ text }) => {
    const words = text.trim().split(/\s+/).filter(Boolean);
    return `${words.length} words`;
  },
});

export default {
  tools: [countWords],
  hooks: {
    "tool.after"(input, output) {
      log.debug(`${input.tool} returned ${output.output.length} characters`);
    },
  },
} satisfies Plugin;
