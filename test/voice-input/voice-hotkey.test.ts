import { describe, it, expect, vi } from "vitest";
import {
	VOICE_TOGGLE_COMMAND_ID,
	WHISPER_TOGGLE_COMMAND_ID,
	getEffectiveHotkeys,
	matchesHotkeyEvent,
	resolveVoiceTakeoverHotkeys,
	shouldInterceptVoiceHotkey,
	type HotkeyLike,
	type HotkeyManagerLike,
	type KeyboardEventLike,
} from "../../src/voice-input/voice-hotkey";

function makeEvent(
	overrides: Partial<KeyboardEventLike> = {},
): KeyboardEventLike {
	return {
		key: "m",
		ctrlKey: true,
		metaKey: false,
		altKey: false,
		shiftKey: false,
		repeat: false,
		isComposing: false,
		...overrides,
	};
}

function makeHotkeyManager(map: {
	custom?: Record<string, HotkeyLike[] | undefined>;
	defaults?: Record<string, HotkeyLike[] | undefined>;
}): HotkeyManagerLike {
	return {
		getHotkeys: vi.fn((id: string) => map.custom?.[id]),
		getDefaultHotkeys: vi.fn((id: string) => map.defaults?.[id]),
	};
}

function mockFocused(viewId: string, hasFocus: boolean) {
	return { viewId, hasFocus: () => hasFocus };
}

describe("getEffectiveHotkeys", () => {
	it("returns custom hotkeys when present", () => {
		const hm = makeHotkeyManager({
			custom: {
				[WHISPER_TOGGLE_COMMAND_ID]: [{ modifiers: ["Alt"], key: "V" }],
			},
			defaults: {
				[WHISPER_TOGGLE_COMMAND_ID]: [{ modifiers: ["Mod"], key: "M" }],
			},
		});
		expect(getEffectiveHotkeys(hm, WHISPER_TOGGLE_COMMAND_ID)).toEqual([
			{ modifiers: ["Alt"], key: "V" },
		]);
	});

	it("respects explicit empty array unbind and does not fall back to defaults", () => {
		const hm = makeHotkeyManager({
			custom: {
				[WHISPER_TOGGLE_COMMAND_ID]: [],
			},
			defaults: {
				[WHISPER_TOGGLE_COMMAND_ID]: [{ modifiers: ["Mod"], key: "M" }],
			},
		});
		expect(getEffectiveHotkeys(hm, WHISPER_TOGGLE_COMMAND_ID)).toEqual([]);
	});

	it("falls back to defaults when custom hotkeys are undefined", () => {
		const hm = makeHotkeyManager({
			custom: {},
			defaults: {
				[WHISPER_TOGGLE_COMMAND_ID]: [{ modifiers: ["Mod"], key: "M" }],
			},
		});
		expect(getEffectiveHotkeys(hm, WHISPER_TOGGLE_COMMAND_ID)).toEqual([
			{ modifiers: ["Mod"], key: "M" },
		]);
	});

	it("returns empty array when hotkeyManager is undefined", () => {
		expect(
			getEffectiveHotkeys(undefined, WHISPER_TOGGLE_COMMAND_ID),
		).toEqual([]);
	});
});

describe("resolveVoiceTakeoverHotkeys", () => {
	it("combines Agent Client voice toggle and Whisper recording bindings", () => {
		const hm = makeHotkeyManager({
			custom: {
				[VOICE_TOGGLE_COMMAND_ID]: [
					{ modifiers: ["Mod", "Shift"], key: "V" },
				],
				[WHISPER_TOGGLE_COMMAND_ID]: [{ modifiers: ["Mod"], key: "M" }],
			},
		});
		expect(resolveVoiceTakeoverHotkeys(hm)).toEqual([
			{ modifiers: ["Mod", "Shift"], key: "V" },
			{ modifiers: ["Mod"], key: "M" },
		]);
	});
});

describe("matchesHotkeyEvent", () => {
	it("matches Mod+M as Ctrl+M on Windows/Linux", () => {
		const hotkey: HotkeyLike = { modifiers: ["Mod"], key: "M" };
		expect(matchesHotkeyEvent(makeEvent(), hotkey, false)).toBe(true);
		expect(
			matchesHotkeyEvent(
				makeEvent({ ctrlKey: false, metaKey: true }),
				hotkey,
				false,
			),
		).toBe(false);
	});

	it("matches Mod+M as Cmd+M on macOS", () => {
		const hotkey: HotkeyLike = { modifiers: ["Mod"], key: "M" };
		expect(
			matchesHotkeyEvent(
				makeEvent({ ctrlKey: false, metaKey: true }),
				hotkey,
				true,
			),
		).toBe(true);
		expect(matchesHotkeyEvent(makeEvent(), hotkey, true)).toBe(false);
	});

	it("matches case-insensitively and normalizes Space", () => {
		expect(
			matchesHotkeyEvent(
				makeEvent({ key: "M" }),
				{ modifiers: ["Ctrl"], key: "m" },
				false,
			),
		).toBe(true);
		expect(
			matchesHotkeyEvent(
				makeEvent({ key: " ", ctrlKey: true }),
				{ modifiers: ["Ctrl"], key: "Space" },
				false,
			),
		).toBe(true);
	});

	it("rejects extra modifiers", () => {
		const hotkey: HotkeyLike = { modifiers: ["Mod"], key: "M" };
		expect(
			matchesHotkeyEvent(makeEvent({ shiftKey: true }), hotkey, false),
		).toBe(false);
		expect(
			matchesHotkeyEvent(makeEvent({ altKey: true }), hotkey, false),
		).toBe(false);
		expect(
			matchesHotkeyEvent(makeEvent({ metaKey: true }), hotkey, false),
		).toBe(false);
	});

	it("ignores repeat and IME composing events", () => {
		const hotkey: HotkeyLike = { modifiers: ["Mod"], key: "M" };
		expect(
			matchesHotkeyEvent(makeEvent({ repeat: true }), hotkey, false),
		).toBe(false);
		expect(
			matchesHotkeyEvent(makeEvent({ isComposing: true }), hotkey, false),
		).toBe(false);
	});

	it("rejects empty hotkey key", () => {
		expect(
			matchesHotkeyEvent(
				makeEvent(),
				{ modifiers: ["Mod"], key: "" },
				false,
			),
		).toBe(false);
	});
});

describe("shouldInterceptVoiceHotkey (decision-state matrix)", () => {
	const defaultHm = makeHotkeyManager({
		custom: {
			[WHISPER_TOGGLE_COMMAND_ID]: [{ modifiers: ["Mod"], key: "M" }],
		},
	});

	it("state 1 & 2 & 3: intercepts Ctrl+M when target chat view has DOM focus", () => {
		expect(
			shouldInterceptVoiceHotkey({
				focusedView: mockFocused("chat-a", true),
				targetViewId: "chat-a",
				event: makeEvent(),
				hotkeyManager: defaultHm,
				isMac: false,
			}),
		).toBe(true);
	});

	it("state 4: does not intercept for non-focused sibling chat view", () => {
		expect(
			shouldInterceptVoiceHotkey({
				focusedView: mockFocused("chat-a", true),
				targetViewId: "chat-b",
				event: makeEvent(),
				hotkeyManager: defaultHm,
				isMac: false,
			}),
		).toBe(false);
	});

	it("state 4b: selfView DOM focus selects only the chat owning focus even when registry lags", () => {
		const chatA = mockFocused("chat-a", true);
		const chatB = mockFocused("chat-b", false);
		expect(
			shouldInterceptVoiceHotkey({
				focusedView: chatA,
				targetViewId: "chat-a",
				event: makeEvent(),
				hotkeyManager: defaultHm,
				isMac: false,
			}),
		).toBe(true);
		expect(
			shouldInterceptVoiceHotkey({
				focusedView: chatB,
				targetViewId: "chat-b",
				event: makeEvent(),
				hotkeyManager: defaultHm,
				isMac: false,
			}),
		).toBe(false);
	});

	it("state 5 & 6 & 7: does not intercept when note, minimized floating chat, or palette has focus", () => {
		expect(
			shouldInterceptVoiceHotkey({
				focusedView: mockFocused("chat-a", false),
				targetViewId: "chat-a",
				event: makeEvent(),
				hotkeyManager: defaultHm,
				isMac: false,
			}),
		).toBe(false);
		expect(
			shouldInterceptVoiceHotkey({
				focusedView: null,
				targetViewId: "chat-a",
				event: makeEvent(),
				hotkeyManager: defaultHm,
				isMac: false,
			}),
		).toBe(false);
	});

	it("state 9: matches custom voice-input-toggle binding and respects Whisper unbind", () => {
		const hm = makeHotkeyManager({
			custom: {
				[VOICE_TOGGLE_COMMAND_ID]: [
					{ modifiers: ["Mod", "Shift"], key: "V" },
				],
				[WHISPER_TOGGLE_COMMAND_ID]: [],
			},
			defaults: {
				[WHISPER_TOGGLE_COMMAND_ID]: [{ modifiers: ["Mod"], key: "M" }],
			},
		});
		expect(
			shouldInterceptVoiceHotkey({
				focusedView: mockFocused("chat-a", true),
				targetViewId: "chat-a",
				event: makeEvent({ key: "v", shiftKey: true }),
				hotkeyManager: hm,
				isMac: false,
			}),
		).toBe(true);
		expect(
			shouldInterceptVoiceHotkey({
				focusedView: mockFocused("chat-a", true),
				targetViewId: "chat-a",
				event: makeEvent(),
				hotkeyManager: hm,
				isMac: false,
			}),
		).toBe(false);
	});

	it("state 10: ignores repeat and IME composing even when chat is focused", () => {
		expect(
			shouldInterceptVoiceHotkey({
				focusedView: mockFocused("chat-a", true),
				targetViewId: "chat-a",
				event: makeEvent({ repeat: true }),
				hotkeyManager: defaultHm,
				isMac: false,
			}),
		).toBe(false);
		expect(
			shouldInterceptVoiceHotkey({
				focusedView: mockFocused("chat-a", true),
				targetViewId: "chat-a",
				event: makeEvent({ isComposing: true }),
				hotkeyManager: defaultHm,
				isMac: false,
			}),
		).toBe(false);
	});
});
