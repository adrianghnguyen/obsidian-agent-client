import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { Platform } from "obsidian";
import { join } from "path";
import {
	ANTIGRAVITY_CLI_ACP_ARGS,
	ANTIGRAVITY_CLI_EXE,
	ANTIGRAVITY_CLI_NAME,
	ANTIGRAVITY_PRESET_ID,
	getAntigravityAcpSettingsPath,
	getAntigravityAcpTokenPath,
	getAntigravityCliCandidates,
	getAntigravityCliFilename,
	getDefaultAntigravityCliPath,
	hasGeminiApiKey,
	isAntigravityCliCommand,
} from "../src/harnesses/antigravity/paths";
import { antigravityPreset } from "../src/harnesses/antigravity/preset";

/**
 * These tests mock Platform to exercise the macOS/Linux/Windows branches on any host.
 * `path.join` still uses the host separator, so build expected strings with the
 * same `join` — otherwise POSIX literals fail on Windows CI.
 */
function hostPath(...segments: string[]): string {
	return join(...segments);
}

describe("antigravity-paths", () => {
	const originalEnv = { ...process.env };

	afterEach(() => {
		process.env = { ...originalEnv };
		vi.restoreAllMocks();
	});

	beforeEach(() => {
		delete process.env.AGY_ACP_BIN;
	});

	it("exports stable preset id and CLI defaults", () => {
		expect(ANTIGRAVITY_PRESET_ID).toBe("antigravity");
		expect(ANTIGRAVITY_CLI_NAME).toBe("agy");
		expect(ANTIGRAVITY_CLI_EXE).toBe("agy.exe");
		expect(ANTIGRAVITY_CLI_ACP_ARGS).toEqual([
			"acp",
			"--process-per-session",
		]);
	});

	it("uses agy.exe on Windows and agy elsewhere", () => {
		vi.spyOn(Platform, "isWin", "get").mockReturnValue(true);
		expect(getAntigravityCliFilename()).toBe(ANTIGRAVITY_CLI_EXE);
		vi.spyOn(Platform, "isWin", "get").mockReturnValue(false);
		expect(getAntigravityCliFilename()).toBe(ANTIGRAVITY_CLI_NAME);
	});

	it("lists unified agy CLI candidates on macOS", () => {
		vi.spyOn(Platform, "isMacOS", "get").mockReturnValue(true);
		vi.spyOn(Platform, "isWin", "get").mockReturnValue(false);
		process.env.HOME = "/Users/test";
		const candidates = getAntigravityCliCandidates();
		expect(candidates[0]).toBe(
			hostPath("/Users/test", ".local", "bin", ANTIGRAVITY_CLI_NAME),
		);
	});

	it("lists Windows agy.exe candidates", () => {
		vi.spyOn(Platform, "isMacOS", "get").mockReturnValue(false);
		vi.spyOn(Platform, "isWin", "get").mockReturnValue(true);
		process.env.USERPROFILE = "C:\\Users\\test";
		process.env.HOME = "C:\\Users\\test";
		process.env.LOCALAPPDATA = "C:\\Users\\test\\AppData\\Local";
		const candidates = getAntigravityCliCandidates();
		expect(candidates[0]).toMatch(/agy\.exe$/);
		expect(candidates[1]).toMatch(/agy\.exe$/);
	});

	it("points ACP auth at antigravity-acp, not antigravity-cli", () => {
		process.env.HOME = "/home/test";
		process.env.USERPROFILE = "/home/test";
		expect(getAntigravityAcpSettingsPath()).toBe(
			hostPath("/home/test", ".gemini", "antigravity-acp", "settings.json"),
		);
		expect(getAntigravityAcpTokenPath()).toBe(
			hostPath("/home/test", ".gemini", "antigravity-acp", "acp_token.json"),
		);
	});

	it("prefers AGY_ACP_BIN when set", () => {
		vi.spyOn(Platform, "isMacOS", "get").mockReturnValue(true);
		process.env.AGY_ACP_BIN = "/custom/agy";
		expect(getAntigravityCliCandidates()[0]).toBe("/custom/agy");
	});

	it("lists Linux local paths", () => {
		vi.spyOn(Platform, "isMacOS", "get").mockReturnValue(false);
		vi.spyOn(Platform, "isWin", "get").mockReturnValue(false);
		process.env.HOME = "/home/test";
		const candidates = getAntigravityCliCandidates();
		expect(candidates.some((p) => p.includes(join(".local", "bin")))).toBe(
			true,
		);
	});

	it("placeholder default path matches first candidate", () => {
		vi.spyOn(Platform, "isMacOS", "get").mockReturnValue(true);
		vi.spyOn(Platform, "isWin", "get").mockReturnValue(false);
		process.env.HOME = "/Users/test";
		expect(getDefaultAntigravityCliPath()).toBe(
			getAntigravityCliCandidates()[0],
		);
	});

	it("preset defaults to portable agy command with ACP Registry args", () => {
		expect(antigravityPreset.defaultCommand).toBe(ANTIGRAVITY_CLI_NAME);
		expect(antigravityPreset.defaultCommand.startsWith("/")).toBe(false);
		expect(antigravityPreset.defaultArgs).toEqual([
			"acp",
			"--process-per-session",
		]);
	});

	it("recognizes unified agy/antigravity CLI commands and excludes non-CLI names", () => {
		expect(isAntigravityCliCommand("agy")).toBe(true);
		expect(isAntigravityCliCommand("/Users/test/.local/bin/agy")).toBe(true);
		expect(isAntigravityCliCommand("C:\\bin\\agy.exe")).toBe(true);
		expect(isAntigravityCliCommand("./antigravity")).toBe(true);
		expect(isAntigravityCliCommand("/opt/other-agent")).toBe(false);
	});

	it("treats GEMINI_API_KEY in preset env as present without settings.json", () => {
		const previous = process.env.GEMINI_API_KEY;
		delete process.env.GEMINI_API_KEY;
		try {
			expect(hasGeminiApiKey({ GEMINI_API_KEY: "test-key" })).toBe(true);
			expect(hasGeminiApiKey({ GEMINI_API_KEY: "" })).toBe(false);
			expect(hasGeminiApiKey({})).toBe(false);
		} finally {
			if (previous === undefined) {
				delete process.env.GEMINI_API_KEY;
			} else {
				process.env.GEMINI_API_KEY = previous;
			}
		}
	});
});
