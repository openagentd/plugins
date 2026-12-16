import { describe, expect, test } from "bun:test";
import { keyProblem, keybindingProblems } from "../tool/keys.ts";

describe("plugin keybindings, checked the app's way", () => {
	test("keys the app takes", () => {
		for (const k of ["Mod+Shift+E", "ctrl+alt+arrowup", "Mod+,", "Mod++", "Cmd+F5", "Mod+Space"]) expect(keyProblem(k)).toBeNull();
	});

	test("keys the app drops", () => {
		expect(keyProblem("Alt+G")).toContain("needs Mod or Ctrl");
		expect(keyProblem("Mod+Ctrl+G")).toContain("both Mod and Ctrl");
		expect(keyProblem("Mod+Hyper+G")).toContain("unknown modifier 'hyper'");
		expect(keyProblem("Mod+F13")).toContain("unknown key 'F13'");
	});

	test("a key for a command the plugin does not have", () => {
		const manifest = {
			extensions: {
				"dev.openagentd": {
					contributes: {
						commands: [{ id: "draft" }],
						keybindings: [
							{ command: "draft", key: "Mod+Alt+D" },
							{ command: "publish", key: "Mod+Ctrl+P" },
						],
					},
				},
			},
		};
		expect(keybindingProblems(manifest)).toEqual([
			"keybinding Mod+Ctrl+P → publish: the key has both Mod and Ctrl; use one; the app ignores it",
			"keybinding Mod+Ctrl+P → publish: not one of the plugin's commands; the app ignores it",
		]);
	});
});
