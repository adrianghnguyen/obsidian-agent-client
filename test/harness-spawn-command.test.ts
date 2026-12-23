import { describe, it, expect } from "vitest";
import {
	resolveHarnessSpawnArgs,
	resolveHarnessSpawnCommand,
} from "../src/services/harness-spawn-command";
import {
	ANTIGRAVITY_CLI_ACP_ARGS,
	ANTIGRAVITY_CLI_NAME,
} from "../src/harnesses/antigravity/paths";

describe("resolveHarnessSpawnCommand", () => {
	it("keeps Cursor's portable name for login-shell PATH on this device", async () => {
		expect(await resolveHarnessSpawnCommand("cursor", "agent")).toBe(
			"agent",
		);
		expect(await resolveHarnessSpawnCommand("cursor", "")).toBe("agent");
	});

	it("falls back to agent when another device's Cursor path is missing", async () => {
		expect(
			await resolveHarnessSpawnCommand(
				"cursor",
				"C:\\Users\\other\\AppData\\Local\\cursor-agent\\agent.exe",
			),
		).toBe("agent");
		expect(
			await resolveHarnessSpawnCommand(
				"cursor",
				"/Users/other/.local/bin/agent",
			),
		).toBe("agent");
	});

	it("treats Antigravity CLI name as probe-this-machine", async () => {
		const resolved = await resolveHarnessSpawnCommand(
			"antigravity",
			ANTIGRAVITY_CLI_NAME,
		);
		expect(resolved).toBeTruthy();
		expect(resolved).not.toBe("");
	});

	it("leaves other presets unchanged", async () => {
		expect(
			await resolveHarnessSpawnCommand("claude-code-acp", "claude-agent-acp"),
		).toBe("claude-agent-acp");
	});
});

describe("resolveHarnessSpawnArgs", () => {
	it("supplies ACP Registry args for unified agy/antigravity CLI when args are empty", () => {
		expect(
			resolveHarnessSpawnArgs("antigravity", "/Users/me/.local/bin/agy", []),
		).toEqual([...ANTIGRAVITY_CLI_ACP_ARGS]);
		expect(resolveHarnessSpawnArgs("antigravity", "agy", [])).toEqual([
			"acp",
			"--process-per-session",
		]);
		expect(
			resolveHarnessSpawnArgs("antigravity", "/opt/antigravity/antigravity", []),
		).toEqual(["acp", "--process-per-session"]);
	});

	it("respects explicit user args for agy", () => {
		expect(
			resolveHarnessSpawnArgs("antigravity", "/Users/me/.local/bin/agy", [
				"acp",
				"--sandbox",
			]),
		).toEqual(["acp", "--sandbox"]);
	});

	it("leaves other agents unchanged", () => {
		expect(resolveHarnessSpawnArgs("cursor", "agent", [])).toEqual([]);
	});
});
