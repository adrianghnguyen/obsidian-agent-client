import { describe, expect, it } from "vitest";
import {
	appendHotkeyHint,
	CYCLE_SESSION_MODE_COMMAND_ID,
	formatCommandHotkey,
	formatHotkey,
	formatModeHotkeyHint,
	SELECT_MODEL_EFFORT_COMMAND_ID,
	SWITCH_SESSION_MODE_COMMAND_ID,
} from "../src/utils/hotkey-display";
import type { HotkeyManagerLike } from "../src/voice-input/voice-hotkey";

describe("hotkey-display", () => {
	it("formats hotkeys for Windows/Linux and macOS", () => {
		expect(
			formatHotkey({ modifiers: ["Mod", "Shift"], key: "m" }, false),
		).toBe("Ctrl+Shift+M");
		expect(
			formatHotkey({ modifiers: ["Mod", "Shift"], key: "m" }, true),
		).toBe("⇧⌘M");
		expect(
			formatHotkey({ modifiers: ["Alt"], key: "ArrowRight" }, false),
		).toBe("Alt+→");
		expect(
			formatHotkey({ modifiers: ["Shift"], key: "Tab" }, false),
		).toBe("Shift+Tab");
		expect(formatHotkey({ modifiers: ["Ctrl"], key: " " }, false)).toBe(
			"Ctrl+Space",
		);
		expect(formatHotkey({ modifiers: ["Ctrl"], key: "" }, false)).toBe("");
	});

	it("respects custom overrides and explicit unbinds in HotkeyManager", () => {
		const overridden: HotkeyManagerLike = {
			getHotkeys: (id) =>
				id === SELECT_MODEL_EFFORT_COMMAND_ID
					? [{ modifiers: ["Alt"], key: "m" }]
					: undefined,
			getDefaultHotkeys: () => [
				{ modifiers: ["Mod", "Shift"], key: "m" },
			],
		};
		expect(
			formatCommandHotkey(
				overridden,
				SELECT_MODEL_EFFORT_COMMAND_ID,
				false,
			),
		).toBe("Alt+M");

		const unbound: HotkeyManagerLike = {
			getHotkeys: () => [],
			getDefaultHotkeys: () => [
				{ modifiers: ["Mod", "Shift"], key: "m" },
			],
		};
		expect(
			formatCommandHotkey(unbound, SELECT_MODEL_EFFORT_COMMAND_ID, false),
		).toBeUndefined();
	});

	it("appends hotkey hints cleanly without double parentheses", () => {
		expect(appendHotkeyHint("Mode", undefined)).toBe("Mode");
		expect(appendHotkeyHint("Mode", "Shift+Tab")).toBe("Mode (Shift+Tab)");
		expect(
			appendHotkeyHint(
				"Model & Thinking Level (pinned default)",
				"Ctrl+Shift+M",
			),
		).toBe("Model & Thinking Level (pinned default) · Ctrl+Shift+M");
	});

	it("formats mode hotkey hint for switch, cycle, both, or neither", () => {
		const both: HotkeyManagerLike = {
			getHotkeys: (id) => {
				if (id === SWITCH_SESSION_MODE_COMMAND_ID) {
					return [{ modifiers: ["Mod"], key: "p" }];
				}
				if (id === CYCLE_SESSION_MODE_COMMAND_ID) {
					return [{ modifiers: ["Shift"], key: "Tab" }];
				}
				return [];
			},
		};
		expect(formatModeHotkeyHint(both, false)).toBe(
			"Switch: Ctrl+P · Cycle: Shift+Tab",
		);

		const switchOnly: HotkeyManagerLike = {
			getHotkeys: (id) =>
				id === SWITCH_SESSION_MODE_COMMAND_ID
					? [{ modifiers: ["Mod"], key: "p" }]
					: [],
		};
		expect(formatModeHotkeyHint(switchOnly, false)).toBe("Ctrl+P");

		const cycleOnly: HotkeyManagerLike = {
			getHotkeys: (id) =>
				id === CYCLE_SESSION_MODE_COMMAND_ID
					? [{ modifiers: ["Shift"], key: "Tab" }]
					: [],
		};
		expect(formatModeHotkeyHint(cycleOnly, false)).toBe("Cycle: Shift+Tab");

		expect(formatModeHotkeyHint({ getHotkeys: () => [] }, false)).toBeUndefined();
	});
});
