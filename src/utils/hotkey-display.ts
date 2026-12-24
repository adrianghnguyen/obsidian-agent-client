/**
 * Pure helpers for formatting registered Obsidian hotkeys for UI tooltips.
 *
 * Reuses `getEffectiveHotkeys` from `voice-hotkey.ts` so user overrides and
 * explicit unbinds (`[]`) behave identically across the plugin.
 */

import {
	getEffectiveHotkeys,
	type HotkeyLike,
	type HotkeyManagerLike,
} from "../voice-input/voice-hotkey";

export const SELECT_MODEL_EFFORT_COMMAND_ID =
	"agent-client:select-model-effort";
export const SWITCH_SESSION_MODE_COMMAND_ID =
	"agent-client:switch-session-mode";
export const CYCLE_SESSION_MODE_COMMAND_ID = "agent-client:cycle-session-mode";

const KEY_LABELS: Record<string, string> = {
	" ": "Space",
	space: "Space",
	spacebar: "Space",
	arrowup: "↑",
	arrowdown: "↓",
	arrowleft: "←",
	arrowright: "→",
};

function formatKeyLabel(key: string): string {
	const mapped = KEY_LABELS[key.toLowerCase()];
	if (mapped) return mapped;
	if (key.length === 1) return key.toUpperCase();
	return key;
}

/**
 * Format an Obsidian hotkey definition for the current platform.
 * Returns empty string if `hotkey.key` is blank.
 */
export function formatHotkey(hotkey: HotkeyLike, isMac: boolean): string {
	if (!hotkey.key) return "";
	const mods = hotkey.modifiers ?? [];
	const parts: string[] = [];

	if (isMac) {
		if (mods.includes("Ctrl")) parts.push("⌃");
		if (mods.includes("Alt")) parts.push("⌥");
		if (mods.includes("Shift")) parts.push("⇧");
		if (mods.includes("Mod") || mods.includes("Meta")) parts.push("⌘");
		parts.push(formatKeyLabel(hotkey.key));
		return parts.join("");
	}

	if (mods.includes("Ctrl") || mods.includes("Mod")) parts.push("Ctrl");
	if (mods.includes("Alt")) parts.push("Alt");
	if (mods.includes("Shift")) parts.push("Shift");
	if (mods.includes("Meta")) parts.push("Win");
	parts.push(formatKeyLabel(hotkey.key));
	return parts.join("+");
}

/**
 * Return the first effective registered hotkey for `commandId`, formatted for
 * display, or `undefined` when unbound.
 */
export function formatCommandHotkey(
	hotkeyManager: HotkeyManagerLike | undefined,
	commandId: string,
	isMac: boolean,
): string | undefined {
	const hotkeys = getEffectiveHotkeys(hotkeyManager, commandId);
	for (const hk of hotkeys) {
		const formatted = formatHotkey(hk, isMac);
		if (formatted) return formatted;
	}
	return undefined;
}

/**
 * Append a hotkey hint to a control's tooltip without creating double
 * parentheses when the base title already ends with `(...)`.
 */
export function appendHotkeyHint(
	baseTitle: string,
	hotkey: string | undefined,
): string {
	if (!hotkey) return baseTitle;
	if (baseTitle.endsWith(")")) {
		return `${baseTitle} · ${hotkey}`;
	}
	return `${baseTitle} (${hotkey})`;
}

/**
 * Format the mode/plan chip hotkey hint from the switch and cycle commands.
 */
export function formatModeHotkeyHint(
	hotkeyManager: HotkeyManagerLike | undefined,
	isMac: boolean,
): string | undefined {
	const switchHk = formatCommandHotkey(
		hotkeyManager,
		SWITCH_SESSION_MODE_COMMAND_ID,
		isMac,
	);
	const cycleHk = formatCommandHotkey(
		hotkeyManager,
		CYCLE_SESSION_MODE_COMMAND_ID,
		isMac,
	);
	if (switchHk && cycleHk) {
		return `Switch: ${switchHk} · Cycle: ${cycleHk}`;
	}
	if (switchHk) return switchHk;
	if (cycleHk) return `Cycle: ${cycleHk}`;
	return undefined;
}
