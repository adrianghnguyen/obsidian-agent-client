/**
 * Pure helpers for focus-gated voice toggle hotkey matching and Whisper
 * hotkey auto-takeover.
 *
 * Obsidian hotkeys are global; when an Agent Client chat view has DOM focus
 * and voice input is enabled, a capture-phase keydown listener intercepts
 * both Agent Client's own voice toggle binding and Whisper's recording
 * binding so users can reuse the same shortcut (e.g. Ctrl+M / Cmd+M) without
 * a duplicate binding conflict badge in Obsidian Hotkeys.
 */

export const VOICE_TOGGLE_COMMAND_ID = "agent-client:voice-input-toggle";
export const WHISPER_TOGGLE_COMMAND_ID = "whisper:start-stop-recording";

export interface HotkeyLike {
	modifiers: string[];
	key: string;
}

export interface HotkeyManagerLike {
	getHotkeys?: (commandId: string) => HotkeyLike[] | undefined;
	getDefaultHotkeys?: (commandId: string) => HotkeyLike[] | undefined;
}

export interface KeyboardEventLike {
	key: string;
	ctrlKey: boolean;
	metaKey: boolean;
	altKey: boolean;
	shiftKey: boolean;
	repeat?: boolean;
	isComposing?: boolean;
}

/**
 * Return the active hotkey list for a command from Obsidian's HotkeyManager.
 *
 * An explicit empty array (`[]`) from `getHotkeys` means the user intentionally
 * unbound the command, so we must NOT fall back to `getDefaultHotkeys`.
 */
export function getEffectiveHotkeys(
	hotkeyManager: HotkeyManagerLike | undefined,
	commandId: string,
): HotkeyLike[] {
	const custom = hotkeyManager?.getHotkeys?.(commandId);
	if (Array.isArray(custom)) {
		return custom;
	}
	const defaults = hotkeyManager?.getDefaultHotkeys?.(commandId);
	return Array.isArray(defaults) ? defaults : [];
}

/**
 * Collect hotkeys that should toggle Agent Client voice input when a chat
 * view has DOM focus (its own binding plus Whisper's recording binding).
 */
export function resolveVoiceTakeoverHotkeys(
	hotkeyManager: HotkeyManagerLike | undefined,
): HotkeyLike[] {
	return [
		...getEffectiveHotkeys(hotkeyManager, VOICE_TOGGLE_COMMAND_ID),
		...getEffectiveHotkeys(hotkeyManager, WHISPER_TOGGLE_COMMAND_ID),
	];
}

function normalizeKey(key: string): string {
	const lower = key.toLowerCase();
	if (lower === "space" || lower === "spacebar") return " ";
	return lower;
}

/**
 * Return true if `event` exactly matches `hotkey` for the current platform.
 * Guards against key repeat and active IME composition.
 */
export function matchesHotkeyEvent(
	event: KeyboardEventLike,
	hotkey: HotkeyLike,
	isMac: boolean,
): boolean {
	if (event.repeat || event.isComposing) return false;
	if (!hotkey.key) return false;

	const mods = hotkey.modifiers ?? [];
	const wantCtrl = mods.includes("Ctrl") || (!isMac && mods.includes("Mod"));
	const wantMeta = mods.includes("Meta") || (isMac && mods.includes("Mod"));
	const wantAlt = mods.includes("Alt");
	const wantShift = mods.includes("Shift");

	if (
		Boolean(event.ctrlKey) !== wantCtrl ||
		Boolean(event.metaKey) !== wantMeta ||
		Boolean(event.altKey) !== wantAlt ||
		Boolean(event.shiftKey) !== wantShift
	) {
		return false;
	}

	return normalizeKey(event.key) === normalizeKey(hotkey.key);
}

export interface ShouldInterceptVoiceHotkeyParams {
	focusedView: { viewId: string; hasFocus(): boolean } | null | undefined;
	targetViewId: string;
	event: KeyboardEventLike;
	hotkeyManager: HotkeyManagerLike | undefined;
	isMac: boolean;
}

/**
 * Decide whether the capture-phase listener for `targetViewId` should
 * intercept `event` and toggle Agent Client voice input.
 */
export function shouldInterceptVoiceHotkey({
	focusedView,
	targetViewId,
	event,
	hotkeyManager,
	isMac,
}: ShouldInterceptVoiceHotkeyParams): boolean {
	if (!focusedView) return false;
	if (focusedView.viewId !== targetViewId) return false;
	if (!focusedView.hasFocus()) return false;

	const hotkeys = resolveVoiceTakeoverHotkeys(hotkeyManager);
	return hotkeys.some((hotkey) => matchesHotkeyEvent(event, hotkey, isMac));
}
