// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import * as React from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { FileSystemAdapter, TFile } from "obsidian";
import { ToolCallBlock } from "../src/ui/ToolCallBlock";
import type AgentClientPlugin from "../src/plugin";
import type { ToolCallMessageContent } from "../src/types/chat";

afterEach(cleanup);

function makePlugin(options: {
	basePath?: string;
	leaves?: Array<{
		view?: { file?: { path: string } };
		openFile?: ReturnType<typeof vi.fn>;
	}>;
} = {}) {
	const files: Record<string, TFile> = {
		"Notes/Edited.md": new TFile("Notes/Edited.md", "Edited"),
		"Notes/ReadMe.md": new TFile("Notes/ReadMe.md", "ReadMe"),
	};
	const leaves = options.leaves ?? [];
	const newLeafOpenFile = vi.fn().mockResolvedValue(undefined);
	const getLeaf = vi.fn(() => ({ openFile: newLeafOpenFile }));
	const revealLeaf = vi.fn().mockResolvedValue(undefined);
	const adapter = options.basePath
		? new FileSystemAdapter(options.basePath)
		: {};

	const plugin = {
		settings: {
			displaySettings: {
				showEmojis: false,
				autoCollapseDiffs: false,
				diffCollapseThreshold: 100,
			},
		},
		app: {
			vault: {
				adapter,
				getAbstractFileByPath: (path: string) => files[path] ?? null,
			},
			metadataCache: {
				getFirstLinkpathDest: () => null,
			},
			workspace: {
				iterateAllLeaves: (cb: (leaf: unknown) => void) => {
					for (const leaf of leaves) cb(leaf);
				},
				revealLeaf,
				getLeaf,
				openLinkText: vi.fn(),
			},
		},
	} as unknown as AgentClientPlugin;

	return { plugin, files, getLeaf, newLeafOpenFile, revealLeaf };
}

function makeToolCall(
	overrides: Partial<ToolCallMessageContent>,
): ToolCallMessageContent {
	return {
		type: "tool_call",
		toolCallId: "tc-1",
		kind: "edit",
		title: "Edit file",
		status: "completed",
		...overrides,
	};
}

describe("ToolCallBlock clickable locations", () => {
	it("renders in-vault edit and read locations as clickable buttons opening in a new tab with line jump", () => {
		const { plugin, files, getLeaf, newLeafOpenFile } = makePlugin({
			basePath: "/vault",
		});

		const { rerender } = render(
			React.createElement(ToolCallBlock, {
				content: makeToolCall({
					kind: "edit",
					locations: [{ path: "/vault/Notes/Edited.md", line: 12 }],
				}),
				plugin,
				traceVerbosity: "verbose",
				toolCallFailureAnalysis: "standard",
			}),
		);

		const editBtn = screen.getByRole("button", {
			name: "Open Notes/Edited.md:12",
		});
		expect(editBtn.getAttribute("data-tooltip-position")).toBe("top");
		fireEvent.click(editBtn);
		expect(getLeaf).toHaveBeenCalledWith("tab");
		expect(newLeafOpenFile).toHaveBeenCalledWith(files["Notes/Edited.md"], {
			eState: { line: 11 },
		});

		rerender(
			React.createElement(ToolCallBlock, {
				content: makeToolCall({
					kind: "read",
					title: "Read file",
					locations: [{ path: "/vault/Notes/ReadMe.md", line: 3 }],
				}),
				plugin,
				traceVerbosity: "verbose",
				toolCallFailureAnalysis: "standard",
			}),
		);

		const readBtn = screen.getByRole("button", {
			name: "Open Notes/ReadMe.md:3",
		});
		fireEvent.click(readBtn);
		expect(newLeafOpenFile).toHaveBeenCalledWith(files["Notes/ReadMe.md"], {
			eState: { line: 2 },
		});
	});

	it("focuses an existing open tab instead of opening a new one", async () => {
		const existingOpenFile = vi.fn().mockResolvedValue(undefined);
		const existingLeaf = {
			view: { file: { path: "Notes/Edited.md" } },
			openFile: existingOpenFile,
		};
		const { plugin, files, getLeaf, revealLeaf } = makePlugin({
			basePath: "/vault",
			leaves: [existingLeaf],
		});

		render(
			React.createElement(ToolCallBlock, {
				content: makeToolCall({
					kind: "edit",
					locations: [{ path: "/vault/Notes/Edited.md", line: 5 }],
				}),
				plugin,
				traceVerbosity: "verbose",
				toolCallFailureAnalysis: "standard",
			}),
		);

		fireEvent.click(
			screen.getByRole("button", { name: "Open Notes/Edited.md:5" }),
		);
		expect(revealLeaf).toHaveBeenCalledWith(existingLeaf);
		await vi.waitFor(() => {
			expect(existingOpenFile).toHaveBeenCalledWith(
				files["Notes/Edited.md"],
				{ eState: { line: 4 } },
			);
		});
		expect(getLeaf).not.toHaveBeenCalled();
	});

	it("does not toggle a foldable tool call header when clicking or pressing Enter on a location button", () => {
		const { plugin, getLeaf } = makePlugin({ basePath: "/vault" });

		render(
			React.createElement(ToolCallBlock, {
				content: makeToolCall({
					kind: "read",
					title: "Read file",
					status: "completed",
					locations: [{ path: "/vault/Notes/ReadMe.md" }],
					content: [{ type: "content", text: "file body" }],
				}),
				plugin,
				traceVerbosity: "compact",
				toolCallFailureAnalysis: "standard",
			}),
		);

		const header = document.querySelector(
			".agent-client-message-tool-call-header-foldable",
		) as HTMLElement;
		expect(header).toBeTruthy();
		expect(header.getAttribute("aria-expanded")).toBe("false");

		const locBtn = screen.getByRole("button", {
			name: "Open Notes/ReadMe.md",
		});
		fireEvent.click(locBtn);
		expect(getLeaf).toHaveBeenCalledWith("tab");
		expect(header.getAttribute("aria-expanded")).toBe("false");

		fireEvent.keyDown(locBtn, { key: "Enter" });
		expect(header.getAttribute("aria-expanded")).toBe("false");
	});

	it("renders out-of-vault and missing locations as plain non-clickable spans", () => {
		const { plugin, getLeaf } = makePlugin({ basePath: "/vault" });

		render(
			React.createElement(ToolCallBlock, {
				content: makeToolCall({
					kind: "edit",
					locations: [
						{ path: "/etc/hosts" },
						{ path: "/vault/Notes/DoesNotExist.md", line: 2 },
					],
				}),
				plugin,
				traceVerbosity: "verbose",
				toolCallFailureAnalysis: "standard",
			}),
		);

		expect(screen.queryByRole("button", { name: /^Open / })).toBeNull();
		expect(
			document.querySelectorAll(
				"button.agent-client-message-tool-call-location",
			).length,
		).toBe(0);
		const spans = document.querySelectorAll(
			"span.agent-client-message-tool-call-location",
		);
		expect(spans.length).toBe(2);
		expect(spans[0].textContent).toBe("/etc/hosts");
		expect(spans[1].textContent).toBe("Notes/DoesNotExist.md:2");
		expect(getLeaf).not.toHaveBeenCalled();
	});
});
