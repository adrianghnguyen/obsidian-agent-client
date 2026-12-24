// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { mkdtemp, rm, writeFile } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { pathToFileURL } from "url";

vi.mock("../src/ui/shared/MarkdownRenderer", () => ({
	MarkdownRenderer: ({ text }: { text: string }) =>
		React.createElement("div", { className: "markdown-rendered" }, text),
}));
import {
	extractPlanDocumentInfo,
	hasUserFacingArtifactMetadata,
	isExitPlanModeTool,
	isPlanDocumentPath,
	isPlanDocumentToolCall,
	resolveLocalArtifactImages,
} from "../src/utils/plan-documents";
import { ToolCallBlock } from "../src/ui/ToolCallBlock";
import { savePlanDocumentToVault } from "../src/ui/PlanDocumentBlock";
import { MessageBubble } from "../src/ui/MessageBubble";
import { TurnTraceRenderer } from "../src/ui/TurnTraceRenderer";
import { ChatExporter } from "../src/services/chat-exporter";
import type AgentClientPlugin from "../src/plugin";
import type { ChatMessage, ToolCallMessageContent } from "../src/types/chat";

afterEach(cleanup);

function makePlugin(): AgentClientPlugin {
	return {
		settings: {
			displaySettings: {
				showEmojis: false,
				autoCollapseDiffs: false,
				diffCollapseThreshold: 10,
			},
			exportSettings: {
				includeImages: false,
				imageLocation: "obsidian",
				imageCustomFolder: "",
			},
		},
		app: {
			vault: { adapter: { basePath: "/vault" } },
			workspace: { openLinkText: vi.fn() },
		},
	} as unknown as AgentClientPlugin;
}

describe("isPlanDocumentPath", () => {
	it("matches Antigravity brain artifacts including Windows leading-slash paths", () => {
		expect(
			isPlanDocumentPath(
				"/C:/Users/me/.gemini/antigravity-cli/brain/sess-123/plan.md",
			),
		).toBe(true);
		expect(
			isPlanDocumentPath(
				"C:\\Users\\me\\.gemini\\antigravity\\brain\\sess-123\\implementation_plan.md",
			),
		).toBe(true);
		expect(
			isPlanDocumentPath(
				"/home/me/.gemini/antigravity/brain/abc/walkthrough.md",
			),
		).toBe(true);
		expect(
			isPlanDocumentPath(
				"/home/me/.gemini/antigravity/brain/abc/task.md",
			),
		).toBe(true);
	});

	it("matches Cursor and Claude plan paths", () => {
		expect(
			isPlanDocumentPath("/home/me/.cursor/plans/refactor.plan.md"),
		).toBe(true);
		expect(isPlanDocumentPath("notes/my-feature.plan.md")).toBe(true);
		expect(
			isPlanDocumentPath("/Users/me/.claude/plans/sunny-river.md"),
		).toBe(true);
	});

	it("matches exact generic plan.md and implementation_plan.md only", () => {
		expect(isPlanDocumentPath("plan.md")).toBe(true);
		expect(isPlanDocumentPath("/repo/PLAN.MD")).toBe(true);
		expect(isPlanDocumentPath("docs/implementation_plan.md")).toBe(true);
	});

	it("rejects ordinary vault notes with 'plan' in the filename", () => {
		expect(isPlanDocumentPath("Notes/plan for failure.md")).toBe(false);
		expect(isPlanDocumentPath("Notes/project plan.md")).toBe(false);
		expect(isPlanDocumentPath("Notes/my-plan.md")).toBe(false);
		expect(isPlanDocumentPath("README.md")).toBe(false);
		expect(isPlanDocumentPath(null)).toBe(false);
	});
});

describe("isExitPlanModeTool and hasUserFacingArtifactMetadata", () => {
	it("detects Claude ExitPlanMode tool calls", () => {
		expect(isExitPlanModeTool("ExitPlanMode", null)).toBe(true);
		expect(isExitPlanModeTool("exit_plan_mode", null)).toBe(true);
		expect(
			isExitPlanModeTool("Tool", { _toolName: "ExitPlanMode" }),
		).toBe(true);
		expect(isExitPlanModeTool("Read file", null)).toBe(false);
	});

	it("detects Antigravity UserFacing markdown artifacts", () => {
		expect(
			hasUserFacingArtifactMetadata({
				ArtifactMetadata: { UserFacing: true },
				Path: "C:\\Users\\me\\brain\\s1\\learning_proposal.md",
				Content: "# Proposal",
			}),
		).toBe(true);

		expect(
			hasUserFacingArtifactMetadata(
				JSON.stringify({
					ArtifactMetadata: { UserFacing: true },
					Path: "/C:/Users/me/brain/s1/diagram.png",
				}),
			),
		).toBe(false);

		expect(
			hasUserFacingArtifactMetadata({
				ArtifactMetadata: { UserFacing: false },
				Path: "/C:/Users/me/brain/s1/notes.md",
			}),
		).toBe(false);
	});
});

describe("extractPlanDocumentInfo", () => {
	it("extracts Antigravity plan.md with diff, summary, and RequestFeedback", () => {
		const call: ToolCallMessageContent = {
			type: "tool_call",
			toolCallId: "tc-agy-1",
			kind: "edit",
			status: "completed",
			title: "File /C:/Users/me/.gemini/antigravity-cli/brain/s1/plan.md",
			locations: [
				{
					path: "/C:/Users/me/.gemini/antigravity-cli/brain/s1/plan.md",
				},
			],
			rawInput: {
				ArtifactMetadata: {
					UserFacing: true,
					RequestFeedback: true,
					Summary: "Proposed architecture for plan rendering",
				},
				Content: "# Plan\n\n- Step 1\n",
				Overwrite: true,
				Path: "C:\\Users\\me\\.gemini\\antigravity-cli\\brain\\s1\\plan.md",
			},
			content: [
				{
					type: "diff",
					path: "/C:/Users/me/.gemini/antigravity-cli/brain/s1/plan.md",
					newText: "\uFEFF<!-- s1 -->\n# Plan\n\n- Step 1\n",
				},
			],
		};

		const info = extractPlanDocumentInfo(call);
		expect(info).not.toBeNull();
		expect(info?.label).toBe("Plan");
		expect(info?.fileName).toBe("plan.md");
		expect(info?.requestFeedback).toBe(true);
		expect(info?.summary).toBe("Proposed architecture for plan rendering");
		expect(info?.source).toBe("antigravity");
		expect(info?.markdown).toBe("# Plan\n\n- Step 1\n");
		expect(info?.needsCursorDiskLookup).toBe(false);
	});

	it("extracts custom Antigravity UserFacing artifact like learning_proposal.md", () => {
		const call: ToolCallMessageContent = {
			type: "tool_call",
			toolCallId: "tc-agy-2",
			kind: "edit",
			status: "completed",
			title: "File /C:/Users/me/.gemini/antigravity-cli/brain/s1/learning_proposal.md",
			rawInput: JSON.stringify({
				ArtifactMetadata: {
					UserFacing: true,
					RequestFeedback: false,
					Summary: "Study schedule",
				},
				Content: "## Week 1\nRead chapters 1-3",
				Path: "C:\\Users\\me\\.gemini\\antigravity-cli\\brain\\s1\\learning_proposal.md",
			}),
		};

		const info = extractPlanDocumentInfo(call);
		expect(info).not.toBeNull();
		expect(info?.label).toBe("Learning Proposal");
		expect(info?.fileName).toBe("learning_proposal.md");
		expect(info?.requestFeedback).toBe(false);
		expect(info?.summary).toBe("Study schedule");
		expect(info?.markdown).toBe("## Week 1\nRead chapters 1-3");
	});

	it("extracts Claude ExitPlanMode markdown from rawInput.plan", () => {
		const call: ToolCallMessageContent = {
			type: "tool_call",
			toolCallId: "tc-claude-1",
			kind: "think",
			status: "completed",
			title: "ExitPlanMode",
			rawInput: {
				plan: "---\ntitle: Auth\n---\n# Auth Plan\n\n1. Add token check",
			},
		};

		const info = extractPlanDocumentInfo(call);
		expect(info).not.toBeNull();
		expect(info?.label).toBe("Plan");
		expect(info?.source).toBe("claude");
		expect(info?.markdown).toBe("# Auth Plan\n\n1. Add token check");
	});

	it("ignores read-only tool calls on plan.md and ordinary vault notes", () => {
		expect(
			isPlanDocumentToolCall({
				kind: "read",
				title: "Read plan.md",
				locations: [{ path: "plan.md" }],
			}),
		).toBe(false);

		expect(
			isPlanDocumentToolCall({
				kind: "edit",
				title: "Edit Notes/plan for failure.md",
				locations: [{ path: "Notes/plan for failure.md" }],
				content: [
					{
						type: "diff",
						path: "Notes/plan for failure.md",
						newText: "# Notes",
					},
				],
			}),
		).toBe(false);
	});
});

describe("ToolCallBlock plan document UI", () => {
	it("renders Antigravity plan.md expanded by default without DiffRenderer", () => {
		const call: ToolCallMessageContent = {
			type: "tool_call",
			toolCallId: "tc-ui-1",
			kind: "edit",
			status: "completed",
			title: "File /C:/Users/me/.gemini/antigravity-cli/brain/s1/plan.md",
			locations: [
				{
					path: "/C:/Users/me/.gemini/antigravity-cli/brain/s1/plan.md",
				},
			],
			rawInput: {
				ArtifactMetadata: {
					UserFacing: true,
					RequestFeedback: true,
					Summary: "Summary line",
				},
				Content: "## Steps\n\n- First step",
				Path: "C:\\Users\\me\\.gemini\\antigravity-cli\\brain\\s1\\plan.md",
			},
			content: [
				{
					type: "diff",
					path: "/C:/Users/me/.gemini/antigravity-cli/brain/s1/plan.md",
					newText: "## Steps\n\n- First step",
				},
			],
		};

		const { container } = render(
			React.createElement(ToolCallBlock, {
				content: call,
				plugin: makePlugin(),
				traceVerbosity: "compact",
				toolCallFailureAnalysis: "lenient",
			}),
		);

		expect(
			container.querySelector(".agent-client-plan-document"),
		).not.toBeNull();
		expect(
			container.querySelector(".agent-client-tool-call-diff"),
		).toBeNull();
		expect(screen.getByText("Feedback requested")).toBeTruthy();
		expect(screen.getByText("Summary line")).toBeTruthy();
		expect(
			container.querySelector(".agent-client-plan-document-body"),
		).not.toBeNull();

		// Collapsible header toggles body without nested button ARIA violation
		const header = container.querySelector(
			".agent-client-plan-document-header",
		)!;
		const toggle = container.querySelector(
			".agent-client-plan-document-toggle",
		)!;
		expect(header.getAttribute("role")).toBeNull();
		expect(toggle.getAttribute("role")).toBe("button");
		expect(toggle.getAttribute("aria-expanded")).toBe("true");
		fireEvent.keyDown(toggle, { key: "Enter" });
		expect(toggle.getAttribute("aria-expanded")).toBe("false");
		expect(
			container.querySelector(".agent-client-plan-document-body"),
		).toBeNull();
		fireEvent.click(toggle);
		expect(toggle.getAttribute("aria-expanded")).toBe("true");
	});

	it("renders Claude ExitPlanMode expanded by default at hidden verbosity", () => {
		const call: ToolCallMessageContent = {
			type: "tool_call",
			toolCallId: "tc-ui-2",
			kind: "think",
			status: "completed",
			title: "ExitPlanMode",
			rawInput: { plan: "# Claude Plan\n\nShip it." },
		};

		const { container } = render(
			React.createElement(ToolCallBlock, {
				content: call,
				plugin: makePlugin(),
				traceVerbosity: "hidden",
				toolCallFailureAnalysis: "lenient",
			}),
		);

		expect(
			container.querySelector(".agent-client-plan-document-body"),
		).not.toBeNull();
	});
});

describe("ChatExporter plan document export", () => {
	it("exports Antigravity and Claude plan tool calls as [!plan] callouts", async () => {
		const exporter = new ChatExporter(makePlugin());
		const messages: ChatMessage[] = [
			{
				id: "m1",
				role: "assistant",
				timestamp: new Date("2026-01-01T00:00:00Z"),
				content: [
					{
						type: "tool_call",
						toolCallId: "tc-exp-1",
						kind: "edit",
						status: "completed",
						title: "File /C:/Users/me/.gemini/antigravity-cli/brain/s1/plan.md",
						rawInput: {
							ArtifactMetadata: {
								UserFacing: true,
								RequestFeedback: true,
								Summary: "Plan summary",
							},
							Content: "# Heading\n\nBody text",
							Path: "C:\\Users\\me\\.gemini\\antigravity-cli\\brain\\s1\\plan.md",
						},
						content: [
							{
								type: "diff",
								path: "/C:/Users/me/.gemini/antigravity-cli/brain/s1/plan.md",
								newText: "# Heading\n\nBody text",
							},
						],
					},
					{
						type: "tool_call",
						toolCallId: "tc-exp-2",
						kind: "think",
						status: "completed",
						title: "ExitPlanMode",
						rawInput: { plan: "## Step 1\nDo it" },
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

		expect(md).toContain("> [!plan] Plan — Feedback requested");
		expect(md).toContain("> Plan summary");
		expect(md).toContain("> # Heading");
		expect(md).toContain("> Body text");
		expect(md).toContain("> [!plan] Plan\n> ## Step 1\n> Do it");
		expect(md).not.toContain("```diff");
	});
});

describe("resolveLocalArtifactImages", () => {
	it("rewrites in-directory images (relative, file:///, Windows /C:/) to data URIs and blocks traversal", async () => {
		const root = await mkdtemp(join(tmpdir(), "artifact-img-"));
		const artifactDir = join(root, "brain");
		const outsidePng = join(root, "secret.png");
		const insidePng = join(artifactDir, "shot.png");
		const bigPng = join(artifactDir, "huge.png");

		const { mkdir } = await import("fs/promises");
		await mkdir(artifactDir, { recursive: true });
		const pngBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
		await writeFile(outsidePng, pngBytes);
		await writeFile(insidePng, pngBytes);
		await writeFile(bigPng, Buffer.alloc(5 * 1024 * 1024 + 10));

		try {
			const artifactPath = join(artifactDir, "walkthrough.md");
			const winSlashPath =
				"/" + insidePng.replace(/\\/g, "/").replace(/^\/+/, "");
			const fileUrl = pathToFileURL(insidePng).toString();

			const md = [
				"![rel](shot.png)",
				`![file](${fileUrl})`,
				`![winslash](${winSlashPath})`,
				"![traversal](../secret.png)",
				"![missing](missing.png)",
				"![huge](huge.png)",
				"![web](https://example.com/a.png)",
			].join("\n");

			const resolved = await resolveLocalArtifactImages(md, artifactPath);
			const expectedDataUri = `data:image/png;base64,${pngBytes.toString("base64")}`;

			expect(resolved).toContain(`![rel](${expectedDataUri})`);
			expect(resolved).toContain(`![file](${expectedDataUri})`);
			expect(resolved).toContain(`![winslash](${expectedDataUri})`);
			expect(resolved).toContain("![traversal](../secret.png)");
			expect(resolved).toContain("![missing](missing.png)");
			expect(resolved).toContain("![huge](huge.png)");
			expect(resolved).toContain("![web](https://example.com/a.png)");
		} finally {
			await rm(root, { recursive: true, force: true });
		}
	});
});

describe("PlanDocumentBlock header actions and prop threading", () => {
	function makeVaultPlugin() {
		const files = new Map<string, { path: string; content: string }>();
		const folders = new Set<string>();
		const openFile = vi.fn().mockResolvedValue(undefined);
		const plugin = {
			settings: {
				displaySettings: {
					showEmojis: false,
					autoCollapseDiffs: false,
					diffCollapseThreshold: 10,
				},
				exportSettings: {
					defaultFolder: "Plans",
					includeImages: false,
					imageLocation: "obsidian",
					imageCustomFolder: "",
				},
			},
			app: {
				vault: {
					adapter: { basePath: "/vault" },
					getAbstractFileByPath: (p: string) =>
						files.get(p) ?? (folders.has(p) ? { path: p } : null),
					createFolder: vi.fn(async (p: string) => {
						folders.add(p);
					}),
					create: vi.fn(async (p: string, content: string) => {
						const f = { path: p, content };
						files.set(p, f);
						return f;
					}),
				},
				workspace: {
					openLinkText: vi.fn(),
					getLeaf: () => ({ openFile }),
				},
			},
		} as unknown as AgentClientPlugin;
		return { plugin, files, openFile };
	}

	it("supports Copy, collision-safe Save to vault, and Approve without collapsing", async () => {
		const writeText = vi.fn().mockResolvedValue(undefined);
		Object.defineProperty(navigator, "clipboard", {
			value: { writeText },
			configurable: true,
		});

		const { plugin, files, openFile } = makeVaultPlugin();
		const onQuickReply = vi.fn();

		const call: ToolCallMessageContent = {
			type: "tool_call",
			toolCallId: "tc-actions-1",
			kind: "edit",
			status: "completed",
			title: "File /C:/Users/me/.gemini/antigravity-cli/brain/s1/plan.md",
			rawInput: {
				ArtifactMetadata: {
					UserFacing: true,
					RequestFeedback: true,
					Summary: "Ready for review",
				},
				Content: "# Action Plan\n\n- Ship it",
				Path: "C:\\Users\\me\\.gemini\\antigravity-cli\\brain\\s1\\plan.md",
			},
		};

		const { container } = render(
			React.createElement(ToolCallBlock, {
				content: call,
				plugin,
				traceVerbosity: "compact",
				toolCallFailureAnalysis: "lenient",
				onQuickReply,
				isSending: false,
			}),
		);

		// Copy
		fireEvent.click(screen.getByRole("button", { name: "Copy plan markdown" }));
		expect(writeText).toHaveBeenCalledWith("# Action Plan\n\n- Ship it");
		expect(
			container.querySelector(".agent-client-plan-document-body"),
		).not.toBeNull();

		// Save to vault (collision-safe)
		fireEvent.click(screen.getByRole("button", { name: "Save plan to vault" }));
		await waitFor(() => {
			expect(files.has("Plans/plan.md")).toBe(true);
		});
		expect(openFile).toHaveBeenCalledTimes(1);

		fireEvent.click(screen.getByRole("button", { name: "Save plan to vault" }));
		await waitFor(() => {
			expect(files.has("Plans/plan_2.md")).toBe(true);
		});
		expect(openFile).toHaveBeenCalledTimes(2);
		expect(
			container.querySelector(".agent-client-plan-document-body"),
		).not.toBeNull();

		// Approve (fires once, disables, does not collapse)
		const approveBtn = screen.getByRole<HTMLButtonElement>("button", {
			name: "Approve plan",
		});
		expect(approveBtn.disabled).toBe(false);
		fireEvent.click(approveBtn);
		expect(onQuickReply).toHaveBeenCalledTimes(1);
		expect(onQuickReply).toHaveBeenCalledWith("Approve");
		expect(approveBtn.disabled).toBe(true);
		expect(approveBtn.textContent).toBe("Approved");
		expect(
			container.querySelector(".agent-client-plan-document-body"),
		).not.toBeNull();
	});

	it("savePlanDocumentToVault never overwrites existing notes", async () => {
		const { plugin, files } = makeVaultPlugin();
		const first = await savePlanDocumentToVault(plugin, "# One", "plan.md");
		const second = await savePlanDocumentToVault(plugin, "# Two", "plan.md");
		expect(first).toBe("Plans/plan.md");
		expect(second).toBe("Plans/plan_2.md");
		expect(files.get("Plans/plan.md")?.content).toBe("# One");
		expect(files.get("Plans/plan_2.md")?.content).toBe("# Two");
	});

	it("threads onQuickReply and isSending through TurnTraceRenderer and MessageBubble", () => {
		const { plugin } = makeVaultPlugin();
		const onQuickReply = vi.fn();
		const planCall: ToolCallMessageContent = {
			type: "tool_call",
			toolCallId: "tc-thread-1",
			kind: "edit",
			status: "completed",
			title: "File /C:/Users/me/.gemini/antigravity-cli/brain/s1/plan.md",
			rawInput: {
				ArtifactMetadata: { UserFacing: true, RequestFeedback: true },
				Content: "# Threaded Plan",
				Path: "C:\\Users\\me\\.gemini\\antigravity-cli\\brain\\s1\\plan.md",
			},
		};
		const messages: ChatMessage[] = [
			{
				id: "u1",
				role: "user",
				content: [{ type: "text", text: "Plan this" }],
			},
			{
				id: "a1",
				role: "assistant",
				content: [planCall],
			},
		];

		// MessageBubble (full mode)
		const { unmount } = render(
			React.createElement(MessageBubble, {
				message: messages[1],
				plugin,
				traceVerbosity: "full",
				toolCallFailureAnalysis: "lenient",
				showLinkedNotesOnAssistantMessages: false,
				onQuickReply,
				isSending: true,
			}),
		);
		const btnFull = screen.getByRole<HTMLButtonElement>("button", {
			name: "Approve plan",
		});
		expect(btnFull.disabled).toBe(true);
		unmount();

		// TurnTraceRenderer (compact mode)
		render(
			React.createElement(TurnTraceRenderer, {
				segment: {
					turnId: "turn-0",
					userMessageIndex: 0,
					assistantMessageIndices: [1],
				},
				messages,
				plugin,
				traceVerbosity: "compact",
				toolCallFailureAnalysis: "lenient",
				showLinkedNotesOnAssistantMessages: false,
				onQuickReply,
				isSending: false,
			}),
		);
		fireEvent.click(screen.getByRole("button", { name: "Approve plan" }));
		expect(onQuickReply).toHaveBeenCalledWith("Approve");
	});
});
