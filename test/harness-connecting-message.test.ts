import { describe, expect, it } from "vitest";

import { ANTIGRAVITY_CONNECTING_COPY } from "../src/harnesses/antigravity";
import {
	formatHarnessConnectingBanner,
	formatHarnessConnectingEmptyState,
} from "../src/services/harness-connecting-message";

describe("formatHarnessConnectingEmptyState", () => {
	it("appends elapsed to default agent connecting copy", () => {
		expect(
			formatHarnessConnectingEmptyState({
				agentId: "cursor",
				agentLabel: "Cursor",
				elapsedMs: 5000,
			}),
		).toBe("Connecting to Cursor... (0:05)");
	});

	it("appends elapsed to Antigravity copy", () => {
		expect(
			formatHarnessConnectingEmptyState({
				agentId: "antigravity",
				agentLabel: "Antigravity",
				elapsedMs: 125_000,
			}),
		).toBe(`${ANTIGRAVITY_CONNECTING_COPY} (2:05)`);
	});
});

describe("formatHarnessConnectingBanner", () => {
	it("explains that new messages will be queued when none are queued yet", () => {
		expect(
			formatHarnessConnectingBanner({
				agentId: "claude-code",
				agentLabel: "Claude Code",
				elapsedMs: 3000,
				queuedCount: 0,
			}),
		).toBe("Connecting to Claude Code... (0:03) — messages sent now will be queued");
	});

	it("shows singular queued count when 1 message is waiting", () => {
		expect(
			formatHarnessConnectingBanner({
				agentId: "claude-code",
				agentLabel: "Claude Code",
				elapsedMs: 4000,
				queuedCount: 1,
			}),
		).toBe("Connecting to Claude Code... (0:04) — 1 message queued until ready");
	});

	it("shows plural queued count when multiple messages are waiting", () => {
		expect(
			formatHarnessConnectingBanner({
				agentId: "cursor",
				agentLabel: "Cursor",
				elapsedMs: 12_000,
				queuedCount: 2,
			}),
		).toBe("Connecting to Cursor... (0:12) — 2 messages queued until ready");
	});
});
