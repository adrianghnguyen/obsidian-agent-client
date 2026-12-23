// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ElicitationBlock } from "../src/ui/ElicitationBlock";
import { PlanBlock } from "../src/ui/PlanBlock";
import type AgentClientPlugin from "../src/plugin";
import type { ElicitationMessageContent } from "../src/types/chat";

afterEach(cleanup);

function makePlugin(): AgentClientPlugin {
	return {
		settings: { displaySettings: { showEmojis: false } },
		app: {
			vault: { adapter: { basePath: "/vault" } },
			workspace: { openLinkText: vi.fn() },
		},
	} as unknown as AgentClientPlugin;
}

describe("ElicitationBlock UI", () => {
	const agyContent: ElicitationMessageContent = {
		type: "elicitation",
		requestId: "req-agy-1",
		message: "The agent has a question.",
		isActive: true,
		fields: [
			{
				kind: "single_select",
				name: "q1",
				title: "Pick a color",
				required: true,
				options: [
					{ value: "1", label: "Red" },
					{ value: "2", label: "Blue" },
				],
				otherFieldName: "q1_other",
				otherPlaceholder: "Optional free-form answer to: Pick a color",
			},
		],
	};

	it("renders field.title prominently and submits selected option", () => {
		const onRespond = vi.fn().mockResolvedValue(undefined);
		render(
			React.createElement(ElicitationBlock, {
				content: agyContent,
				plugin: makePlugin(),
				onRespondElicitation: onRespond,
			}),
		);

		expect(screen.getByText("Pick a color")).toBeTruthy();
		expect(screen.getByText("The agent has a question.")).toBeTruthy();
		const submit = screen.getByRole("button", {
			name: "Submit",
		});
		expect(submit.disabled).toBe(true);

		fireEvent.click(screen.getByLabelText("Blue"));
		expect(submit.disabled).toBe(false);

		fireEvent.click(submit);
		expect(onRespond).toHaveBeenCalledWith("req-agy-1", {
			action: "accept",
			content: { q1: "2" },
		});
	});

	it("supports integrated Other write-in input and submits companion q1_other", () => {
		const onRespond = vi.fn().mockResolvedValue(undefined);
		render(
			React.createElement(ElicitationBlock, {
				content: agyContent,
				plugin: makePlugin(),
				onRespondElicitation: onRespond,
			}),
		);

		fireEvent.click(screen.getByLabelText("Other"));
		const input = screen.getByPlaceholderText(
			"Optional free-form answer to: Pick a color",
		);
		fireEvent.change(input, { target: { value: "Emerald Green" } });

		const submit = screen.getByRole("button", {
			name: "Submit",
		});
		expect(submit.disabled).toBe(false);
		fireEvent.click(submit);

		expect(onRespond).toHaveBeenCalledWith("req-agy-1", {
			action: "accept",
			content: { q1_other: "Emerald Green" },
		});
	});

	it("handles Decline, Cancel, Escape, queued, and resolved states", () => {
		const onRespond = vi.fn().mockResolvedValue(undefined);
		const plugin = makePlugin();
		const { rerender, container } = render(
			React.createElement(ElicitationBlock, {
				content: agyContent,
				plugin,
				onRespondElicitation: onRespond,
			}),
		);

		fireEvent.click(screen.getByRole("button", { name: "Decline" }));
		expect(onRespond).toHaveBeenCalledWith("req-agy-1", {
			action: "decline",
		});

		fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
		expect(onRespond).toHaveBeenCalledWith("req-agy-1", {
			action: "cancel",
		});

		fireEvent.keyDown(
			container.querySelector(".agent-client-elicitation-active")!,
			{ key: "Escape" },
		);
		expect(onRespond).toHaveBeenCalledTimes(3);

		rerender(
			React.createElement(ElicitationBlock, {
				content: { ...agyContent, isActive: false },
				plugin,
			}),
		);
		expect(screen.getByText("Queued question...")).toBeTruthy();

		rerender(
			React.createElement(ElicitationBlock, {
				content: {
					...agyContent,
					isActive: false,
					response: {
						action: "accept",
						content: { q1_other: "Emerald Green" },
					},
				},
				plugin,
			}),
		);
		expect(screen.getByText("Answered")).toBeTruthy();
		expect(screen.getByText("Emerald Green")).toBeTruthy();
	});

	it("steps through multi-question prompts one question at a time and preserves drafts", () => {
		const onRespond = vi.fn().mockResolvedValue(undefined);
		const multiContent: ElicitationMessageContent = {
			type: "elicitation",
			requestId: "req-multi-1",
			message: "The agent has 3 questions.",
			isActive: true,
			fields: [
				{
					kind: "single_select",
					name: "q1",
					title: "First question",
					required: true,
					options: [
						{ value: "a", label: "Option A" },
						{ value: "b", label: "Option B" },
					],
				},
				{
					kind: "string",
					name: "q2",
					title: "Second question",
					required: false,
				},
				{
					kind: "single_select",
					name: "q3",
					title: "Third question",
					required: true,
					options: [
						{ value: "x", label: "Option X" },
						{ value: "y", label: "Option Y" },
					],
				},
			],
		};

		render(
			React.createElement(ElicitationBlock, {
				content: multiContent,
				plugin: makePlugin(),
				onRespondElicitation: onRespond,
			}),
		);

		expect(screen.getByText("Question 1 of 3")).toBeTruthy();
		expect(screen.getByText("First question")).toBeTruthy();
		expect(screen.queryByText("Second question")).toBeNull();
		expect(screen.queryByText("The agent has 3 questions.")).toBeNull();

		const back = screen.getByRole("button", { name: "Back" });
		const next = screen.getByRole("button", { name: "Next" });
		expect(back.disabled).toBe(true);
		expect(next.disabled).toBe(true);

		fireEvent.click(screen.getByLabelText("Option A"));
		expect(next.disabled).toBe(false);
		fireEvent.click(next);

		expect(screen.getByText("Question 2 of 3")).toBeTruthy();
		expect(screen.getByText("Second question")).toBeTruthy();
		const textIn = screen.getByPlaceholderText("Type your answer...");
		fireEvent.change(textIn, { target: { value: "keep this" } });
		fireEvent.keyDown(textIn, { key: "Enter" });

		expect(screen.getByText("Question 3 of 3")).toBeTruthy();
		expect(screen.getByText("Third question")).toBeTruthy();
		const submit = screen.getByRole("button", { name: "Submit" });
		expect(submit.disabled).toBe(true);

		fireEvent.click(screen.getByLabelText("Option Y"));
		expect(submit.disabled).toBe(false);

		// Jump back via dot to verify draft persisted
		fireEvent.click(
			screen.getByRole("tab", { name: "Question 2: Second question" }),
		);
		expect(
			screen.getByPlaceholderText("Type your answer...").value,
		).toBe("keep this");

		// Jump straight to step 3 via dot and submit
		fireEvent.click(
			screen.getByRole("tab", { name: "Question 3: Third question" }),
		);
		fireEvent.click(screen.getByRole("button", { name: "Submit" }));

		expect(onRespond).toHaveBeenCalledWith("req-multi-1", {
			action: "accept",
			content: { q1: "a", q2: "keep this", q3: "y" },
		});
	});

	it("shows remaining-count cue on final step when an earlier required question is unanswered", () => {
		const multiContent: ElicitationMessageContent = {
			type: "elicitation",
			requestId: "req-multi-err",
			message: "Two questions",
			isActive: true,
			fields: [
				{
					kind: "single_select",
					name: "q1",
					title: "Required first",
					required: true,
					options: [{ value: "1", label: "One" }],
				},
				{
					kind: "single_select",
					name: "q2",
					title: "Required second",
					required: true,
					options: [{ value: "2", label: "Two" }],
				},
			],
		};

		render(
			React.createElement(ElicitationBlock, {
				content: multiContent,
				plugin: makePlugin(),
			}),
		);

		fireEvent.click(
			screen.getByRole("tab", { name: "Question 2: Required second" }),
		);
		fireEvent.click(screen.getByLabelText("Two"));
		expect(
			screen.getByText("1 earlier question needs an answer."),
		).toBeTruthy();
		expect(screen.getByRole("button", { name: "Submit" }).disabled).toBe(
			true,
		);
	});

	it("reacts to live showEmojis changes via settingsService", () => {
		let state = { displaySettings: { showEmojis: true } };
		const listeners = new Set<() => void>();
		const plugin = {
			settings: state,
			settingsService: {
				getSnapshot: () => state,
				subscribe: (cb: () => void) => {
					listeners.add(cb);
					return () => listeners.delete(cb);
				},
			},
			app: {
				vault: { adapter: { basePath: "/vault" } },
				workspace: { openLinkText: vi.fn() },
			},
		} as unknown as AgentClientPlugin;

		const { container } = render(
			React.createElement(ElicitationBlock, {
				content: agyContent,
				plugin,
			}),
		);
		expect(
			container.querySelectorAll(".agent-client-elicitation-icon").length,
		).toBe(1);

		act(() => {
			state = { displaySettings: { showEmojis: false } };
			listeners.forEach((cb) => cb());
		});
		expect(
			container.querySelectorAll(".agent-client-elicitation-icon").length,
		).toBe(0);
	});
});

describe("PlanBlock UI", () => {
	it("renders items progress count and clickable vault file plans", () => {
		const plugin = makePlugin();
		const { rerender } = render(
			React.createElement(PlanBlock, {
				plugin,
				content: {
					type: "plan",
					kind: "items",
					entries: [
						{ content: "Read", status: "completed", priority: "high" },
						{ content: "Write", status: "pending", priority: "low" },
					],
				},
			}),
		);
		expect(screen.getByText("1/2")).toBeTruthy();
		expect(screen.getByText("Read")).toBeTruthy();
		expect(screen.getByText("Write")).toBeTruthy();

		rerender(
			React.createElement(PlanBlock, {
				plugin,
				content: {
					type: "plan",
					kind: "file",
					uri: "file:///vault/plans/refactor.md",
				},
			}),
		);
		const btn = screen.getByRole("button", { name: "refactor.md" });
		fireEvent.click(btn);
		expect(plugin.app.workspace.openLinkText).toHaveBeenCalledWith(
			"plans/refactor.md",
			"",
		);
	});
});
