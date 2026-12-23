import { describe, it, expect } from "vitest";
import { extractToolCallMeta } from "../src/acp/session-meta";

describe("extractToolCallMeta", () => {
	it("extracts parentToolUseId, subagent, and title from _meta.antigravity", () => {
		expect(
			extractToolCallMeta({
				antigravity: {
					parentToolUseId: "parent-123",
					subagent: true,
					title: "Research worker",
				},
			}),
		).toEqual({
			parentToolUseId: "parent-123",
			subagent: true,
			title: "Research worker",
		});
	});

	it("preserves _meta.claudeCode and root extraction", () => {
		expect(
			extractToolCallMeta({
				claudeCode: {
					parent_tool_use_id: "cc-parent",
					subagent: true,
					title: "Claude task",
				},
			}),
		).toEqual({
			parentToolUseId: "cc-parent",
			subagent: true,
			title: "Claude task",
		});
	});
});
