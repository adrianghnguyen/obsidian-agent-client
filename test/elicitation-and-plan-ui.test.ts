// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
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
		}) as HTMLButtonElement;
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
		}) as HTMLButtonElement;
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
