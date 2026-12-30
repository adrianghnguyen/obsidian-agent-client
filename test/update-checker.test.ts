/**
 * Tests for the update checker's package-migration rules.
 *
 * Only the local (no-network) migration branch is meaningful here: the
 * stubbed `requestUrl` always rejects, so version-check paths resolve to
 * null through checkAgentUpdate's catch — deterministically, offline.
 */

import { describe, it, expect, beforeEach, vi } from "vitest";
import * as obsidian from "obsidian";
import { checkAgentUpdate } from "../src/services/update-checker";
import { resetHarnessUpdateCheckCaches } from "../src/harnesses/shared/update-check";

describe("checkAgentUpdate — package migration rules", () => {
	beforeEach(() => {
		resetHarnessUpdateCheckCaches();
		vi.restoreAllMocks();
	});

	it("flags the renamed Claude adapter at any version", async () => {
		const result = await checkAgentUpdate({
			name: "@zed-industries/claude-code-acp",
		});
		expect(result?.title).toBe("Package Migration Required");
		expect(result?.suggestion).toBe(
			"npm uninstall -g @zed-industries/claude-code-acp && npm install -g @agentclientprotocol/claude-agent-acp",
		);
	});

	it("flags codex-acp below 1.0.0 and targets the old npm package", async () => {
		const result = await checkAgentUpdate({
			name: "codex-acp",
			version: "0.16.0",
		});
		expect(result?.title).toBe("Package Migration Required");
		expect(result?.message).toContain("@zed-industries/codex-acp");
		expect(result?.suggestion).toBe(
			"npm uninstall -g @zed-industries/codex-acp && npm install -g @agentclientprotocol/codex-acp",
		);
	});

	it("does not flag codex-acp 1.x (the successor package)", async () => {
		expect(
			await checkAgentUpdate({ name: "codex-acp", version: "1.1.9" }),
		).toBeNull();
	});

	it("does not flag codex-acp when the version cannot prove the old package", async () => {
		expect(await checkAgentUpdate({ name: "codex-acp" })).toBeNull();
		expect(
			await checkAgentUpdate({ name: "codex-acp", version: "unknown" }),
		).toBeNull();
	});

	it("returns null for unknown agents", async () => {
		expect(
			await checkAgentUpdate({ name: "some-agent", version: "1.0.0" }),
		).toBeNull();
	});
});

describe("checkAgentUpdate — harness dispatch and caching", () => {
	beforeEach(() => {
		resetHarnessUpdateCheckCaches();
		vi.restoreAllMocks();
	});

	it("checks Antigravity updates via releases.json and caches the response", async () => {
		const spy = vi.spyOn(obsidian, "requestUrl").mockResolvedValue({
			json: {
				latest: {
					cli: {
						version: "1.6.6",
						url: "/docs/changelog/?tab=cli#rel-cli-1.6.6",
					},
				},
			},
			text: "",
		} as never);

		const older = await checkAgentUpdate({
			agentId: "antigravity",
			name: "Antigravity ACP Server",
			version: "1.5.8",
		});
		expect(older?.title).toBe("Agent Update Available");
		expect(older?.message).toContain("1.5.8 → 1.6.6");
		expect(older?.suggestion).toBe("agy update");
		expect(older?.link).toEqual({
			text: "Release notes",
			url: "https://antigravity.google/docs/changelog/?tab=cli#rel-cli-1.6.6",
		});

		const current = await checkAgentUpdate({
			agentId: "antigravity",
			name: "Antigravity ACP Server",
			version: "1.6.6",
		});
		expect(current).toBeNull();
		expect(spy).toHaveBeenCalledTimes(1);
	});

	it("does not cache Antigravity network failures", async () => {
		const spy = vi
			.spyOn(obsidian, "requestUrl")
			.mockRejectedValueOnce(new Error("offline"))
			.mockResolvedValueOnce({
				json: { latest: { cli: { version: "1.6.6" } } },
				text: "",
			} as never);

		expect(
			await checkAgentUpdate({
				agentId: "antigravity",
				name: "Antigravity ACP Server",
				version: "1.5.8",
			}),
		).toBeNull();

		const retry = await checkAgentUpdate({
			agentId: "antigravity",
			name: "Antigravity ACP Server",
			version: "1.5.8",
		});
		expect(retry?.title).toBe("Agent Update Available");
		expect(retry?.suggestion).toBe("agy update");
		expect(spy).toHaveBeenCalledTimes(2);
	});
});
