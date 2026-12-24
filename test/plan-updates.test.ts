// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import { cleanup, render, screen, waitFor } from "@testing-library/react";

vi.mock("../src/ui/shared/MarkdownRenderer", () => ({
	MarkdownRenderer: ({ text }: { text: string }) =>
		React.createElement("div", { className: "markdown-rendered" }, text),
}));
import { mkdtemp, rm, writeFile } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { pathToFileURL } from "url";
import { applySingleUpdate } from "../src/services/message-state";
import { ChatExporter } from "../src/services/chat-exporter";
import { PlanBlock } from "../src/ui/PlanBlock";
import type AgentClientPlugin from "../src/plugin";
import type { ChatMessage } from "../src/types/chat";

afterEach(cleanup);

describe("native ACP plan updates and removal", () => {
	it("updates named plans in place across turns and preserves unnamed v1 plans", () => {
		let messages: ChatMessage[] = [];
		const index = new Map<string, number>();

		messages = applySingleUpdate(
			messages,
			{
				type: "plan",
				sessionId: "s1",
				entries: [
					{ content: "Legacy step", status: "pending", priority: "medium" },
				],
			},
			index,
		);

		messages = applySingleUpdate(
			messages,
			{
				type: "plan_update",
				sessionId: "s1",
				planId: "p-main",
				plan: {
					kind: "items",
					entries: [
						{ content: "Step 1", status: "in_progress", priority: "high" },
						{ content: "Step 2", status: "pending", priority: "low" },
					],
				},
			},
			index,
		);

		// New user message + assistant reply starts another turn
		messages = applySingleUpdate(
			messages,
			{ type: "user_message_chunk", sessionId: "s1", text: "Continue" },
			index,
		);
		messages = applySingleUpdate(
			messages,
			{ type: "agent_message_chunk", sessionId: "s1", text: "Working..." },
			index,
		);

		// Update p-main in place (even though it lives in turn 1)
		messages = applySingleUpdate(
			messages,
			{
				type: "plan_update",
				sessionId: "s1",
				planId: "p-main",
				plan: {
					kind: "items",
					entries: [
						{ content: "Step 1", status: "completed", priority: "high" },
						{ content: "Step 2", status: "in_progress", priority: "low" },
					],
				},
			},
			index,
		);

		expect(messages[0].content).toHaveLength(2);
		const legacy = messages[0].content[0];
		const named = messages[0].content[1];
		expect(legacy.type).toBe("plan");
		expect(named.type).toBe("plan");
		if (named.type === "plan") {
			expect(named.planId).toBe("p-main");
			expect(named.entries?.[0].status).toBe("completed");
		}
		// Should not duplicate p-main into turn 2
		expect(messages[2].content.some((c) => c.type === "plan")).toBe(false);
	});

	it("supports markdown and file plan updates and removes plans cleanly", () => {
		let messages: ChatMessage[] = [];
		const index = new Map<string, number>();

		messages = applySingleUpdate(
			messages,
			{
				type: "plan_update",
				sessionId: "s1",
				planId: "p-md",
				plan: { kind: "markdown", content: "## Goal\nShip it" },
			},
			index,
		);
		messages = applySingleUpdate(
			messages,
			{
				type: "plan_update",
				sessionId: "s1",
				planId: "p-file",
				plan: { kind: "file", uri: "file:///vault/plan.md" },
			},
			index,
		);

		expect(messages).toHaveLength(1);
		expect(messages[0].content).toHaveLength(2);

		messages = applySingleUpdate(
			messages,
			{ type: "plan_removed", sessionId: "s1", planId: "p-md" },
			index,
		);
		expect(messages[0].content).toHaveLength(1);
		expect(
			messages[0].content[0].type === "plan" &&
				messages[0].content[0].planId,
		).toBe("p-file");

		// Removing the last block drops the empty assistant message
		messages = applySingleUpdate(
			messages,
			{ type: "plan_removed", sessionId: "s1", planId: "p-file" },
			index,
		);
		expect(messages).toHaveLength(0);
	});

	it("exports items, markdown, and file plans plus resolved elicitations", async () => {
		const exporter = new ChatExporter({
			app: { vault: { adapter: {} } },
			settings: {
				exportSettings: {
					includeImages: false,
					imageLocation: "obsidian",
					imageCustomFolder: "",
				},
			},
		} as unknown as AgentClientPlugin);

		const messages: ChatMessage[] = [
			{
				id: "m1",
				role: "assistant",
				timestamp: new Date("2026-01-01T00:00:00Z"),
				content: [
					{
						type: "plan",
						planId: "p1",
						kind: "markdown",
						markdown: "Line 1\nLine 2",
					},
					{
						type: "plan",
						planId: "p2",
						kind: "file",
						uri: "file:///vault/plan.md",
					},
					{
						type: "elicitation",
						requestId: "req-1",
						message: "The agent has a question.",
						fields: [
							{
								kind: "single_select",
								name: "q1",
								title: "Which option?",
								required: true,
								options: [{ value: "a", label: "Alpha" }],
							},
						],
						response: { action: "accept", content: { q1: "a" } },
					},
				],
			},
		];

		const md = await (
			exporter as unknown as {
				convertMessagesToMarkdown: (
					messages: ChatMessage[],
					agentLabel: string,
					exportFilePath: string,
				) => Promise<string>;
			}
		).convertMessagesToMarkdown(messages, "Agent", "chat.md");

		expect(md).toContain("> [!plan] Plan\n> Line 1\n> Line 2");
		expect(md).toContain("[file:///vault/plan.md](file:///vault/plan.md)");
		expect(md).toContain("> [!question] Question\n> - Which option?: Alpha");
	});

	it("renders outside-vault file plans inline on desktop and falls back when unreadable", async () => {
		const dir = await mkdtemp(join(tmpdir(), "plan-block-"));
		const planPath = join(dir, "plan.md");
		await writeFile(planPath, "# Local Plan\n\n- Step A\n", "utf8");

		const plugin = {
			settings: { displaySettings: { showEmojis: false } },
			app: {
				vault: { adapter: { basePath: "/vault" } },
				workspace: { openLinkText: vi.fn() },
			},
		} as unknown as AgentClientPlugin;

		try {
			const { container, rerender } = render(
				React.createElement(PlanBlock, {
					plugin,
					content: {
						type: "plan",
						kind: "file",
						uri: pathToFileURL(planPath).toString(),
					},
				}),
			);

			await waitFor(() => {
				expect(
					container.querySelector(".agent-client-plan-document-body"),
				).not.toBeNull();
			});
			expect(screen.getByText("plan.md")).toBeTruthy();

			const missingPath = join(dir, "missing.md");
			rerender(
				React.createElement(PlanBlock, {
					plugin,
					content: {
						type: "plan",
						kind: "file",
						uri: pathToFileURL(missingPath).toString(),
					},
				}),
			);

			await waitFor(() => {
				expect(
					container.querySelector(
						".agent-client-message-plan-file-path",
					),
				).not.toBeNull();
			});
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});
});
