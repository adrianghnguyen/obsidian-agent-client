// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
} from "@testing-library/react";
import {
	SearchableModelDropdown,
	type ModelPickerHandle,
} from "../src/ui/SearchableModelDropdown";
import type { ModelSelectItem } from "../src/utils/model-select-search";

afterEach(cleanup);

const items: ModelSelectItem[] = Array.from({ length: 12 }, (_, i) => ({
	value: `model-${i}`,
	label: i === 3 ? "Claude Sonnet" : i === 4 ? "Claude Opus" : `Model ${i}`,
	groupName: i < 6 ? "Anthropic" : "Other",
}));

function renderDropdown(onChange = vi.fn(), currentValue = "model-0") {
	return {
		onChange,
		...render(
			React.createElement(SearchableModelDropdown, {
				label: "Model 0",
				title: "Model",
				items,
				currentValue,
				onChange,
			}),
		),
	};
}

describe("SearchableModelDropdown", () => {
	it("autofocuses the search field at the top of the open list", () => {
		renderDropdown();
		fireEvent.click(screen.getByTitle("Model"));
		const input = screen.getByLabelText("Search models");
		expect(input).toBe(document.activeElement);
		expect(screen.getByRole("listbox").firstElementChild).toBe(input);
	});

	it("removes non-matching rows and highlights substrings without innerHTML", () => {
		renderDropdown();
		fireEvent.click(screen.getByTitle("Model"));
		fireEvent.change(screen.getByLabelText("Search models"), {
			target: { value: "claude" },
		});
		const options = screen.getAllByRole("option");
		expect(options).toHaveLength(2);
		expect(options.some((el) => el.textContent?.includes("Model 1"))).toBe(
			false,
		);
		const marks = document.querySelectorAll(
			".agent-client-model-search-match",
		);
		expect(marks.length).toBeGreaterThan(0);
		for (const mark of Array.from(marks)) {
			expect(mark.innerHTML).toBe("Claude");
			expect(mark.childNodes.length).toBe(1);
			expect(mark.childNodes[0].nodeType).toBe(Node.TEXT_NODE);
		}
	});

	it("ANDs a second token and shows an empty state for garbage", () => {
		renderDropdown();
		fireEvent.click(screen.getByTitle("Model"));
		const input = screen.getByLabelText("Search models");
		fireEvent.change(input, { target: { value: "claude opus" } });
		expect(screen.getAllByRole("option")).toHaveLength(1);
		fireEvent.change(input, { target: { value: "zzzz-nope" } });
		expect(screen.getByText("No models match “zzzz-nope”")).toBeTruthy();
		expect(screen.queryAllByRole("option")).toHaveLength(0);
	});

	it("selects a single remaining match with Enter and restores an empty query next open", () => {
		const { onChange } = renderDropdown();
		fireEvent.click(screen.getByTitle("Model"));
		const input = screen.getByLabelText("Search models");
		fireEvent.change(input, { target: { value: "opus" } });
		fireEvent.keyDown(input, { key: "Enter" });
		expect(onChange).toHaveBeenCalledWith("model-4");
		expect(screen.queryByLabelText("Search models")).toBeNull();
		expect(
			document.querySelector(".agent-client-toolbar-dropdown-label")
				?.textContent,
		).toBe("Claude Opus");
		fireEvent.click(screen.getByTitle("Model"));
		expect(screen.getByLabelText("Search models")).toHaveProperty(
			"value",
			"",
		);
	});

	it("does nothing on Enter when several rows remain unhighlighted", () => {
		const { onChange } = renderDropdown();
		fireEvent.click(screen.getByTitle("Model"));
		fireEvent.keyDown(screen.getByLabelText("Search models"), {
			key: "Enter",
		});
		expect(onChange).not.toHaveBeenCalled();
	});

	it("closes on Escape without selecting", () => {
		const { onChange } = renderDropdown();
		fireEvent.click(screen.getByTitle("Model"));
		fireEvent.keyDown(screen.getByLabelText("Search models"), {
			key: "Escape",
		});
		expect(onChange).not.toHaveBeenCalled();
		expect(screen.queryByLabelText("Search models")).toBeNull();
	});

	it("toggles per-row pin without selecting or closing, and tints the closed chip only when active value matches", () => {
		const onChange = vi.fn();
		const onTogglePin = vi.fn();
		const { rerender } = render(
			React.createElement(SearchableModelDropdown, {
				label: "Low",
				title: "Thinking Level",
				items: [
					{ value: "low", label: "Low" },
					{ value: "high", label: "High" },
				],
				currentValue: "low",
				onChange,
				searchable: false,
				pinnedValue: "high",
				onTogglePin,
			}),
		);

		const trigger = screen.getByTitle("Thinking Level (default: High)");
		expect(trigger.classList.contains("is-pinned-value")).toBe(false);
		expect(trigger.getAttribute("aria-haspopup")).toBe("dialog");

		fireEvent.click(trigger);
		expect(screen.queryByLabelText("Search models")).toBeNull();
		expect(screen.getByRole("dialog", { name: "Thinking Level" })).toBeTruthy();

		const highPin = screen.getByLabelText("Pin High as default");
		expect(highPin.getAttribute("aria-pressed")).toBe("true");
		expect(highPin.getAttribute("title")).toBe("Unpin High as default");
		expect(highPin.classList.contains("is-pinned")).toBe(true);

		const lowPin = screen.getByLabelText("Pin Low as default");
		expect(lowPin.getAttribute("aria-pressed")).toBe("false");
		fireEvent.click(lowPin);

		expect(onTogglePin).toHaveBeenCalledWith("low");
		expect(onChange).not.toHaveBeenCalled();
		// Popover stays open so user sees the pin update immediately
		expect(screen.getByRole("dialog")).toBeTruthy();

		// Escape closes dialog even while a pin button has focus, restoring focus to trigger
		fireEvent.keyDown(lowPin, { key: "Escape" });
		expect(screen.queryByRole("dialog")).toBeNull();
		expect(document.activeElement).toBe(trigger);

		// Once active value matches pinnedValue, closed chip reflects pinned state
		rerender(
			React.createElement(SearchableModelDropdown, {
				label: "Low",
				title: "Thinking Level",
				items: [
					{ value: "low", label: "Low" },
					{ value: "high", label: "High" },
				],
				currentValue: "low",
				onChange,
				searchable: false,
				pinnedValue: "low",
				onTogglePin,
			}),
		);
		const pinnedTrigger = screen.getByTitle(
			"Thinking Level (pinned default)",
		);
		expect(pinnedTrigger.classList.contains("is-pinned-value")).toBe(true);
		expect(
			pinnedTrigger.querySelector(".agent-client-toolbar-dropdown-pin"),
		).toBeTruthy();
	});

	it("runs a unified two-step model → effort flow with back navigation, reactive options, and independent pins", () => {
		const onModelChange = vi.fn();
		const onEffortChange = vi.fn();
		const onModelPin = vi.fn();
		const onEffortPin = vi.fn();

		const makeSecondary = (
			effortValue: string,
			effortItems = [
				{ value: "low", label: "Low" },
				{ value: "high", label: "High" },
			],
			pinnedValue?: string,
		) => ({
			label:
				effortItems.find((i) => i.value === effortValue)?.label ??
				"Effort",
			title: "Effort",
			items: effortItems,
			currentValue: effortValue,
			onChange: onEffortChange,
			pinnedValue,
			onTogglePin: onEffortPin,
		});

		const { rerender } = render(
			React.createElement(SearchableModelDropdown, {
				label: "Claude Sonnet",
				title: "Model",
				items,
				currentValue: "model-3",
				onChange: onModelChange,
				pinnedValue: "model-3",
				onTogglePin: onModelPin,
				secondary: makeSecondary("low", undefined, "high"),
			}),
		);

		// Closed chip shows combined label and diverged title when effort pin differs from active
		const trigger = screen.getByTitle(
			"Model & Effort (default: Model: Claude Sonnet, Effort: High)",
		);
		expect(
			trigger.querySelector(".agent-client-toolbar-dropdown-label")
				?.textContent,
		).toBe("Claude Sonnet · Low");
		expect(trigger.classList.contains("is-pinned-value")).toBe(false);

		// Partial pin (only model pinned & matching, effort unpinned) must not claim full pinned state
		rerender(
			React.createElement(SearchableModelDropdown, {
				label: "Claude Sonnet",
				title: "Model",
				items,
				currentValue: "model-3",
				onChange: onModelChange,
				pinnedValue: "model-3",
				onTogglePin: onModelPin,
				secondary: makeSecondary("low", undefined, undefined),
			}),
		);
		const partialTrigger = screen.getByTitle(
			"Model & Effort (default: Model: Claude Sonnet, Effort: not pinned)",
		);
		expect(partialTrigger.classList.contains("is-pinned-value")).toBe(
			false,
		);
		expect(partialTrigger.classList.contains("is-partial-pin")).toBe(true);

		// Both active values match pinned defaults → pinned blue state
		rerender(
			React.createElement(SearchableModelDropdown, {
				label: "Claude Sonnet",
				title: "Model",
				items,
				currentValue: "model-3",
				onChange: onModelChange,
				pinnedValue: "model-3",
				onTogglePin: onModelPin,
				secondary: makeSecondary("high", undefined, "high"),
			}),
		);
		const pinnedTrigger = screen.getByTitle(
			"Model & Effort (pinned default)",
		);
		expect(pinnedTrigger.classList.contains("is-pinned-value")).toBe(true);
		expect(pinnedTrigger.classList.contains("is-partial-pin")).toBe(false);

		// Step 1: open on model list with Next hint
		fireEvent.click(pinnedTrigger);
		expect(screen.getByText("Next: Effort")).toBeTruthy();
		const search = screen.getByLabelText("Search models");
		expect(document.activeElement).toBe(search);

		// Pinning a model stays on Step 1 without selecting
		fireEvent.click(screen.getByLabelText("Pin Claude Opus as default"));
		expect(onModelPin).toHaveBeenCalledWith("model-4");
		expect(onModelChange).not.toHaveBeenCalled();
		expect(screen.getByLabelText("Search models")).toBeTruthy();

		// Selecting a model calls onChange immediately and transitions to Step 2
		fireEvent.change(search, { target: { value: "opus" } });
		fireEvent.keyDown(search, { key: "Enter" });
		expect(onModelChange).toHaveBeenCalledWith("model-4");
		expect(screen.queryByLabelText("Search models")).toBeNull();
		expect(screen.getByRole("dialog", { name: "Effort" })).toBeTruthy();
		expect(screen.getByLabelText("Back to models").textContent).toContain(
			"Claude Opus",
		);

		// Reactive ACP config update changes effort choices while Step 2 is open
		rerender(
			React.createElement(SearchableModelDropdown, {
				label: "Claude Opus",
				title: "Model",
				items,
				currentValue: "model-4",
				onChange: onModelChange,
				pinnedValue: "model-4",
				onTogglePin: onModelPin,
				secondary: makeSecondary(
					"high",
					[
						{ value: "low", label: "Low" },
						{ value: "high", label: "High" },
						{ value: "max", label: "Max" },
					],
					"high",
				),
			}),
		);
		expect(screen.getByText("Max")).toBeTruthy();

		// Pinning an effort stays on Step 2 without closing
		fireEvent.click(screen.getByLabelText("Pin Max as default"));
		expect(onEffortPin).toHaveBeenCalledWith("max");
		expect(onEffortChange).not.toHaveBeenCalled();
		expect(screen.getByRole("dialog", { name: "Effort" })).toBeTruthy();

		// Back button returns to Step 1
		fireEvent.click(screen.getByLabelText("Back to models"));
		expect(screen.getByLabelText("Search models")).toBeTruthy();

		// Re-advance to Step 2 and return via ArrowLeft / Backspace
		fireEvent.click(screen.getByText("Claude Opus"));
		expect(screen.getByRole("dialog", { name: "Effort" })).toBeTruthy();
		fireEvent.keyDown(document.activeElement as HTMLElement, {
			key: "ArrowLeft",
		});
		expect(screen.getByLabelText("Search models")).toBeTruthy();

		fireEvent.click(screen.getByText("Claude Opus"));
		expect(screen.getByRole("dialog", { name: "Effort" })).toBeTruthy();
		fireEvent.keyDown(document.activeElement as HTMLElement, {
			key: "Backspace",
		});
		expect(screen.getByLabelText("Search models")).toBeTruthy();

		// Re-advance and select an effort → closes and restores focus to trigger
		fireEvent.click(screen.getByText("Claude Opus"));
		fireEvent.click(screen.getByText("Max"));
		expect(onEffortChange).toHaveBeenCalledWith("max");
		expect(screen.queryByRole("dialog")).toBeNull();
		expect(document.activeElement).toBe(pinnedTrigger);
		expect(
			pinnedTrigger.querySelector(".agent-client-toolbar-dropdown-label")
				?.textContent,
		).toBe("Claude Opus · Max");

		// Escape at Step 2 closes without reverting the model selection from Step 1
		fireEvent.click(pinnedTrigger);
		fireEvent.click(screen.getByText("Claude Sonnet"));
		expect(onModelChange).toHaveBeenLastCalledWith("model-3");
		expect(screen.getByRole("dialog", { name: "Effort" })).toBeTruthy();
		fireEvent.keyDown(document.activeElement as HTMLElement, {
			key: "Escape",
		});
		expect(screen.queryByRole("dialog")).toBeNull();
		expect(document.activeElement).toBe(pinnedTrigger);
		expect(onEffortChange).toHaveBeenCalledTimes(1);
	});

	it("toggles via hotkey handle, navigates non-searchable models with arrows, and calls onHotkeyClose", () => {
		const onModelChange = vi.fn();
		const onEffortChange = vi.fn();
		const onHotkeyClose = vi.fn();
		const handleRef: React.MutableRefObject<ModelPickerHandle | null> = {
			current: null,
		};

		const shortModels: ModelSelectItem[] = [
			{ value: "m1", label: "Model One" },
			{ value: "m2", label: "Model Two" },
			{ value: "m3", label: "Model Three" },
		];

		render(
			React.createElement(SearchableModelDropdown, {
				label: "Model One",
				title: "Model",
				items: shortModels,
				currentValue: "m1",
				onChange: onModelChange,
				searchable: false,
				hotkeyHandleRef: handleRef,
				onHotkeyClose,
				secondary: {
					label: "Low",
					title: "Thinking Level",
					items: [
						{ value: "low", label: "Low" },
						{ value: "high", label: "High" },
					],
					currentValue: "low",
					onChange: onEffortChange,
				},
			}),
		);

		act(() => {
			handleRef.current?.toggleFromHotkey();
		});
		expect(screen.getByRole("dialog", { name: "Model" })).toBeTruthy();
		expect(document.activeElement?.getAttribute("data-option-value")).toBe(
			"m1",
		);

		// Down moves to m2, Right advances to Step 2
		fireEvent.keyDown(document.activeElement as HTMLElement, {
			key: "ArrowDown",
		});
		expect(document.activeElement?.getAttribute("data-option-value")).toBe(
			"m2",
		);
		fireEvent.keyDown(document.activeElement as HTMLElement, {
			key: "ArrowRight",
		});
		expect(onModelChange).toHaveBeenCalledWith("m2");
		expect(
			screen.getByRole("dialog", { name: "Thinking Level" }),
		).toBeTruthy();

		// Down moves from Low to High; click (Enter on focused button) applies & calls onHotkeyClose
		fireEvent.keyDown(document.activeElement as HTMLElement, {
			key: "ArrowDown",
		});
		expect(document.activeElement?.getAttribute("data-option-value")).toBe(
			"high",
		);
		fireEvent.click(document.activeElement as HTMLElement);
		expect(onEffortChange).toHaveBeenCalledWith("high");
		expect(onHotkeyClose).toHaveBeenCalledTimes(1);
		expect(screen.queryByRole("dialog")).toBeNull();

		// Re-open via hotkey and toggle off via hotkey → calls onHotkeyClose
		act(() => {
			handleRef.current?.toggleFromHotkey();
		});
		expect(screen.getByRole("dialog", { name: "Model" })).toBeTruthy();
		act(() => {
			handleRef.current?.toggleFromHotkey();
		});
		expect(screen.queryByRole("dialog")).toBeNull();
		expect(onHotkeyClose).toHaveBeenCalledTimes(2);
	});

	it("supports searchable hotkey flow with ArrowRight guard while typing and Escape focus return", () => {
		const onModelChange = vi.fn();
		const onEffortChange = vi.fn();
		const onHotkeyClose = vi.fn();
		const handleRef: React.MutableRefObject<ModelPickerHandle | null> = {
			current: null,
		};

		render(
			React.createElement(SearchableModelDropdown, {
				label: "Claude Sonnet",
				title: "Model",
				items,
				currentValue: "model-3",
				onChange: onModelChange,
				hotkeyHandleRef: handleRef,
				onHotkeyClose,
				secondary: {
					label: "Low",
					title: "Effort",
					items: [
						{ value: "low", label: "Low" },
						{ value: "high", label: "High" },
					],
					currentValue: "low",
					onChange: onEffortChange,
				},
			}),
		);

		act(() => {
			handleRef.current?.toggleFromHotkey();
		});
		const search = screen.getByLabelText("Search models");
		expect(document.activeElement).toBe(search);

		// Empty query: Down highlights model-4 (Claude Opus), Right advances
		fireEvent.keyDown(search, { key: "ArrowDown" });
		fireEvent.keyDown(search, { key: "ArrowRight" });
		expect(onModelChange).toHaveBeenCalledWith("model-4");
		expect(screen.getByRole("dialog", { name: "Effort" })).toBeTruthy();

		// ArrowLeft returns to Step 1
		fireEvent.keyDown(document.activeElement as HTMLElement, {
			key: "ArrowLeft",
		});
		const searchAgain = screen.getByLabelText("Search models");
		expect(searchAgain).toBeTruthy();

		// With non-empty query, ArrowRight must NOT hijack cursor movement
		fireEvent.change(searchAgain, { target: { value: "sonnet" } });
		fireEvent.keyDown(searchAgain, { key: "ArrowRight" });
		expect(screen.queryByRole("dialog", { name: "Effort" })).toBeNull();
		expect(screen.getByLabelText("Search models")).toBeTruthy();

		// Escape cancels and calls onHotkeyClose
		fireEvent.keyDown(searchAgain, { key: "Escape" });
		expect(screen.queryByRole("dialog")).toBeNull();
		expect(onHotkeyClose).toHaveBeenCalledTimes(1);
	});

	it("closes cleanly on single-step model hotkey Enter and refreshes hotkey tooltip on hover", () => {
		let boundHint: string | undefined = "Ctrl+Shift+M";
		const onChange = vi.fn();
		const onHotkeyClose = vi.fn();
		const handleRef: React.MutableRefObject<ModelPickerHandle | null> = {
			current: null,
		};

		render(
			React.createElement(SearchableModelDropdown, {
				label: "Model 0",
				title: "Model",
				items,
				currentValue: "model-0",
				onChange,
				hotkeyHandleRef: handleRef,
				onHotkeyClose,
				getHotkeyHint: () => boundHint,
			}),
		);

		const trigger = screen.getByTitle("Model (Ctrl+Shift+M)");
		expect(trigger.getAttribute("aria-label")).toBe("Model (Ctrl+Shift+M)");
		expect(trigger.getAttribute("data-tooltip-position")).toBe("top");
		boundHint = "Alt+M";
		fireEvent.mouseEnter(trigger);
		expect(trigger.getAttribute("title")).toBe("Model (Alt+M)");
		expect(trigger.getAttribute("aria-label")).toBe("Model (Alt+M)");

		boundHint = undefined;
		fireEvent.mouseEnter(trigger);
		expect(trigger.getAttribute("title")).toBe("Model");
		expect(trigger.getAttribute("aria-label")).toBe("Model");

		act(() => {
			handleRef.current?.toggleFromHotkey();
		});
		const search = screen.getByLabelText("Search models");
		fireEvent.keyDown(search, { key: "Enter" });
		expect(screen.queryByRole("dialog")).toBeNull();
		expect(onHotkeyClose).toHaveBeenCalledTimes(1);
	});

	it("calls onHotkeyClose when secondary options disappear asynchronously during Step 2", () => {
		const onHotkeyClose = vi.fn();
		const handleRef: React.MutableRefObject<ModelPickerHandle | null> = {
			current: null,
		};

		const { rerender } = render(
			React.createElement(SearchableModelDropdown, {
				label: "Gemini Hydrogen",
				title: "Model",
				items: [
					{ value: "h", label: "Gemini Hydrogen" },
					{ value: "orch", label: "Orchestrator (Neon)" },
				],
				currentValue: "h",
				onChange: vi.fn(),
				searchable: false,
				hotkeyHandleRef: handleRef,
				onHotkeyClose,
				secondary: {
					label: "High",
					title: "Thinking Level",
					items: [{ value: "high", label: "High" }],
					currentValue: "high",
					onChange: vi.fn(),
				},
			}),
		);

		act(() => {
			handleRef.current?.toggleFromHotkey();
		});
		fireEvent.keyDown(document.activeElement as HTMLElement, {
			key: "ArrowDown",
		});
		fireEvent.keyDown(document.activeElement as HTMLElement, {
			key: "ArrowRight",
		});
		expect(
			screen.getByRole("dialog", { name: "Thinking Level" }),
		).toBeTruthy();

		// Simulate ACP config_option_update returning a model with no effort option
		rerender(
			React.createElement(SearchableModelDropdown, {
				label: "Orchestrator (Neon)",
				title: "Model",
				items: [
					{ value: "h", label: "Gemini Hydrogen" },
					{ value: "orch", label: "Orchestrator (Neon)" },
				],
				currentValue: "orch",
				onChange: vi.fn(),
				searchable: false,
				hotkeyHandleRef: handleRef,
				onHotkeyClose,
				secondary: undefined,
			}),
		);

		expect(screen.queryByRole("dialog")).toBeNull();
		expect(onHotkeyClose).toHaveBeenCalledTimes(1);
	});

	it("skips step 2 and shows a hint badge for managed-effort models", () => {
		const onChange = vi.fn();
		const onTogglePin = vi.fn();
		const orchDesc =
			"Effort is managed automatically (defaults to High). Selecting skips Thinking Level. Configure in agy with /model.";

		render(
			React.createElement(SearchableModelDropdown, {
				label: "Gemini Neon",
				title: "Model",
				items: [
					{ value: "gemini-4-neon", label: "Gemini Neon" },
					{
						value: "gemini-pro-orchestrator-neon",
						label: "Orchestrator (Neon)",
						hint: "Managed",
						description: orchDesc,
						noSecondaryStep: true,
					},
				],
				currentValue: "gemini-4-neon",
				onChange,
				searchable: false,
				onTogglePin,
				secondary: {
					label: "High",
					title: "Thinking Level",
					items: [{ value: "high", label: "High" }],
					currentValue: "high",
					onChange: vi.fn(),
				},
			}),
		);

		fireEvent.click(screen.getByTitle("Model & Thinking Level"));
		const orchBtn = screen
			.getByText("Orchestrator (Neon)")
			.closest("button") as HTMLButtonElement;
		expect(orchBtn.getAttribute("title")).toBe(orchDesc);
		expect(orchBtn.getAttribute("aria-label")).toBe(
			`Orchestrator (Neon), Managed. ${orchDesc}`,
		);
		expect(orchBtn.textContent).toContain("Managed");
		expect(
			orchBtn.querySelector(".agent-client-model-search-next-icon"),
		).toBeNull();

		// ArrowRight on a noSecondaryStep row does not enter step 2 or close
		orchBtn.focus();
		fireEvent.keyDown(orchBtn, { key: "ArrowRight" });
		expect(
			screen.queryByRole("dialog", { name: "Thinking Level" }),
		).toBeNull();
		expect(onChange).not.toHaveBeenCalled();

		// Clicking selects immediately and closes without flashing step 2
		fireEvent.click(orchBtn);
		expect(onChange).toHaveBeenCalledWith("gemini-pro-orchestrator-neon");
		expect(screen.queryByRole("dialog")).toBeNull();
	});

	it("guards ArrowRight on noSecondaryStep rows in searchable (>10 models) mode", () => {
		const onChange = vi.fn();
		const manyItems: ModelSelectItem[] = [
			...items,
			{
				value: "gemini-pro-orchestrator-neon",
				label: "Orchestrator (Neon)",
				hint: "Managed",
				noSecondaryStep: true,
			},
		];

		render(
			React.createElement(SearchableModelDropdown, {
				label: "Orchestrator (Neon)",
				title: "Model",
				items: manyItems,
				currentValue: "gemini-pro-orchestrator-neon",
				onChange,
				searchable: true,
				secondary: {
					label: "High",
					title: "Thinking Level",
					items: [{ value: "high", label: "High" }],
					currentValue: "high",
					onChange: vi.fn(),
				},
			}),
		);

		fireEvent.click(screen.getByTitle("Model & Thinking Level"));
		const search = screen.getByLabelText("Search models");
		fireEvent.keyDown(search, { key: "ArrowRight" });
		expect(
			screen.queryByRole("dialog", { name: "Thinking Level" }),
		).toBeNull();
		expect(onChange).not.toHaveBeenCalled();
	});
});
