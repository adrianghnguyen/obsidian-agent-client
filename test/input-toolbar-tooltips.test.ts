// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { Platform } from "obsidian";
import { InputToolbar } from "../src/ui/InputToolbar";
import type { SessionConfigOption } from "../src/types/session";
import {
	CYCLE_SESSION_MODE_COMMAND_ID,
	SELECT_MODEL_EFFORT_COMMAND_ID,
	SWITCH_SESSION_MODE_COMMAND_ID,
} from "../src/utils/hotkey-display";
import { TRACE_VERBOSITY_SUMMARY } from "../src/services/trace-verbosity";
import type {
	HotkeyLike,
	HotkeyManagerLike,
} from "../src/voice-input/voice-hotkey";

beforeEach(() => {
	Platform.isMacOS = false;
});

afterEach(cleanup);

function makeHotkeyManager(
	bindings: Record<string, HotkeyLike[]>,
): HotkeyManagerLike {
	return {
		getHotkeys: (id: string) => bindings[id],
		getDefaultHotkeys: () => undefined,
	};
}

const configOptions: SessionConfigOption[] = [
	{
		type: "select",
		id: "mode",
		name: "Mode",
		description: "Session mode",
		category: "mode",
		currentValue: "code",
		options: [
			{ value: "code", name: "Code" },
			{ value: "plan", name: "Plan" },
		],
	},
	{
		type: "select",
		id: "model",
		name: "Model",
		category: "model",
		currentValue: "m1",
		options: [
			{ value: "m1", name: "Model One" },
			{ value: "m2", name: "Model Two" },
		],
	},
	{
		type: "select",
		id: "effort",
		name: "Reasoning Effort",
		currentValue: "high",
		options: [
			{ value: "low", name: "Low" },
			{ value: "high", name: "High" },
		],
	},
	{
		type: "select",
		id: "style",
		name: "Output Style",
		description: "Choose output style",
		currentValue: "concise",
		options: [
			{ value: "concise", name: "Concise" },
			{ value: "detailed", name: "Detailed" },
		],
	},
];

describe("InputToolbar popover tooltips", () => {
	it("sets aria-label and data-tooltip-position on model/effort and all sibling selectors", () => {
		const bindings: Record<string, HotkeyLike[]> = {
			[SELECT_MODEL_EFFORT_COMMAND_ID]: [
				{ modifiers: ["Ctrl", "Shift"], key: "M" },
			],
			[SWITCH_SESSION_MODE_COMMAND_ID]: [
				{ modifiers: ["Alt"], key: "P" },
			],
			[CYCLE_SESSION_MODE_COMMAND_ID]: [
				{ modifiers: ["Shift"], key: "Tab" },
			],
		};

		const { container } = render(
			React.createElement(InputToolbar, {
				isSending: false,
				isSendDisabled: false,
				hasContent: true,
				queuesOnSend: false,
				onSend: vi.fn(),
				onStop: vi.fn(),
				configOptions,
				onConfigOptionChange: vi.fn(),
				traceVerbosity: "compact",
				onTraceVerbosityChange: vi.fn(),
				hotkeyManager: makeHotkeyManager(bindings),
			}),
		);

		const modelBtn = container.querySelector(
			".agent-client-config-selector-model",
		) as HTMLButtonElement;
		const modeBtn = container.querySelector(
			".agent-client-config-selector-mode",
		) as HTMLButtonElement;
		const verbosityBtn = container.querySelector(
			".agent-client-config-selector-verbosity",
		) as HTMLButtonElement;
		const styleBtn = Array.from(
			container.querySelectorAll("button.agent-client-toolbar-dropdown"),
		).find((el) => el.textContent?.includes("Concise")) as HTMLButtonElement;

		expect(modelBtn.getAttribute("aria-label")).toBe(
			"Model & Reasoning Effort (Ctrl+Shift+M)",
		);
		expect(modelBtn.getAttribute("title")).toBe(
			"Model & Reasoning Effort (Ctrl+Shift+M)",
		);
		expect(modelBtn.getAttribute("data-tooltip-position")).toBe("top");

		expect(modeBtn.getAttribute("aria-label")).toBe(
			"Session mode (Switch: Alt+P · Cycle: Shift+Tab)",
		);
		expect(modeBtn.getAttribute("title")).toBe(
			"Session mode (Switch: Alt+P · Cycle: Shift+Tab)",
		);
		expect(modeBtn.getAttribute("data-tooltip-position")).toBe("top");

		expect(verbosityBtn.getAttribute("aria-label")).toBe(
			TRACE_VERBOSITY_SUMMARY,
		);
		expect(verbosityBtn.getAttribute("data-tooltip-position")).toBe("top");

		expect(styleBtn.getAttribute("aria-label")).toBe("Choose output style");
		expect(styleBtn.getAttribute("data-tooltip-position")).toBe("top");

		// Synchronously refreshes aria-label/title on hover when hotkeys change
		bindings[SELECT_MODEL_EFFORT_COMMAND_ID] = [
			{ modifiers: ["Alt"], key: "E" },
		];
		bindings[SWITCH_SESSION_MODE_COMMAND_ID] = [];
		bindings[CYCLE_SESSION_MODE_COMMAND_ID] = [
			{ modifiers: ["Ctrl"], key: "Tab" },
		];

		fireEvent.mouseEnter(modelBtn);
		expect(modelBtn.getAttribute("aria-label")).toBe(
			"Model & Reasoning Effort (Alt+E)",
		);
		expect(modelBtn.getAttribute("title")).toBe(
			"Model & Reasoning Effort (Alt+E)",
		);

		fireEvent.mouseEnter(modeBtn);
		expect(modeBtn.getAttribute("aria-label")).toBe(
			"Session mode (Cycle: Ctrl+Tab)",
		);
		expect(modeBtn.getAttribute("title")).toBe(
			"Session mode (Cycle: Ctrl+Tab)",
		);
	});

	it("sets aria-label and hotkey hint on legacy modes dropdown", () => {
		const hotkeyManager = makeHotkeyManager({
			[SWITCH_SESSION_MODE_COMMAND_ID]: [
				{ modifiers: ["Ctrl"], key: "M" },
			],
		});

		const { container } = render(
			React.createElement(InputToolbar, {
				isSending: false,
				isSendDisabled: false,
				hasContent: false,
				queuesOnSend: false,
				onSend: vi.fn(),
				onStop: vi.fn(),
				modes: {
					currentModeId: "ask",
					availableModes: [
						{ id: "ask", name: "Ask", description: "Ask questions" },
						{ id: "code", name: "Code" },
					],
				},
				onModeChange: vi.fn(),
				traceVerbosity: "compact",
				onTraceVerbosityChange: vi.fn(),
				hotkeyManager,
			}),
		);

		const modeBtn = container.querySelector(
			"button.agent-client-toolbar-dropdown",
		) as HTMLButtonElement;
		expect(modeBtn.getAttribute("aria-label")).toBe(
			"Ask questions (Ctrl+M)",
		);
		expect(modeBtn.getAttribute("data-tooltip-position")).toBe("top");
	});

	it("labels Orchestrator models as Managed effort and surfaces description on the trigger tooltip", () => {
		const orchConfig: SessionConfigOption[] = [
			{
				type: "select",
				id: "model",
				name: "Model",
				category: "model",
				currentValue: "gemini-pro-orchestrator-neon",
				options: [
					{ value: "gemini-4-neon", name: "Gemini Neon" },
					{
						value: "gemini-pro-orchestrator-neon",
						name: "Orchestrator (Neon)",
					},
					{
						value: "gemini-pro-orchestrator",
						name: "Orchestrator (Carbon)",
					},
				],
			},
		];

		const { container } = render(
			React.createElement(InputToolbar, {
				isSending: false,
				isSendDisabled: false,
				hasContent: false,
				queuesOnSend: false,
				onSend: vi.fn(),
				onStop: vi.fn(),
				configOptions: orchConfig,
				onConfigOptionChange: vi.fn(),
				traceVerbosity: "compact",
				onTraceVerbosityChange: vi.fn(),
			}),
		);

		const modelBtn = container.querySelector(
			".agent-client-config-selector-model",
		) as HTMLButtonElement;
		expect(modelBtn.getAttribute("title")).toContain("skips Thinking Level");
		expect(modelBtn.getAttribute("title")).toContain("agy with /model");

		fireEvent.click(modelBtn);
		const header = document.querySelector(
			".agent-client-model-search-title",
		);
		expect(header?.textContent).toBe("Model");
		const neonRow = Array.from(
			document.querySelectorAll(".agent-client-model-search-option"),
		).find((el) => el.textContent?.includes("Orchestrator (Neon)"));
		const carbonRow = Array.from(
			document.querySelectorAll(".agent-client-model-search-option"),
		).find((el) => el.textContent?.includes("Orchestrator (Carbon)"));
		expect(neonRow?.textContent).toContain("Managed");
		expect(carbonRow?.textContent).toContain("Managed");
	});
});
