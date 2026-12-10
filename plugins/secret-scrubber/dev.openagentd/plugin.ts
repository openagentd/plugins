// secret-scrubber: redacts credentials from every tool result before the model
// sees it. OpenAgentd already masks the keys it stores; this catches the rest:
// keys printed by commands, tokens in files, passwords in URLs, private keys,
// and the values of the sensitive environment variables listed in plugin.json.

import { type Plugin } from "openagentd";
import { scrubToolOutput, sensitiveEnvironmentValues } from "./scrub.ts";

// A bundle sees only the variables plugin.json lists, so this is read once at load.
const environmentValues = sensitiveEnvironmentValues();

export default {
  hooks: {
    "tool.after"(input, output) {
      scrubToolOutput(input, output, environmentValues);
    },
  },
} satisfies Plugin;
