/**
 * Platform paths for the unified Antigravity CLI (`agy`).
 *
 * Agent Client spawns `agy acp --process-per-session` directly (matching the
 * official ACP Registry manifest for `antigravity-acp`).
 */

import { access, stat } from "fs/promises";
import { constants } from "fs";
import { homedir } from "os";
import { join } from "path";
import { Platform } from "obsidian";

export const ANTIGRAVITY_PRESET_ID = "antigravity";
export const ANTIGRAVITY_CLI_NAME = "agy";
export const ANTIGRAVITY_CLI_EXE = "agy.exe";
export const ANTIGRAVITY_REGISTRY_CLI_NAME = "antigravity";
/** Default args for the unified Antigravity CLI ACP server (per ACP Registry). */
export const ANTIGRAVITY_CLI_ACP_ARGS: readonly string[] = [
	"acp",
	"--process-per-session",
];
/** ACP authenticate method for GEMINI_API_KEY mode (already in spawn env). */
export const ANTIGRAVITY_SESSION_AUTH_METHOD = "gemini-api-key";

/** Current-platform CLI basename (`agy.exe` on Windows, `agy` elsewhere). */
export function getAntigravityCliFilename(): string {
	return Platform.isWin ? ANTIGRAVITY_CLI_EXE : ANTIGRAVITY_CLI_NAME;
}

/** Return true if command points to the unified `agy` / `antigravity` CLI binary. */
export function isAntigravityCliCommand(command: string): boolean {
	const trimmed = command.trim();
	const name = (trimmed.split(/[\\/]/).pop() ?? "").toLowerCase();
	return (
		name === ANTIGRAVITY_CLI_NAME ||
		name === ANTIGRAVITY_CLI_EXE ||
		name === ANTIGRAVITY_REGISTRY_CLI_NAME ||
		name === `${ANTIGRAVITY_REGISTRY_CLI_NAME}.exe`
	);
}

const home = (): string =>
	process.env.HOME || process.env.USERPROFILE || homedir();

/** Candidate unified `agy` CLI paths in probe order (`AGY_ACP_BIN` first when set). */
export function getAntigravityCliCandidates(): string[] {
	const candidates: string[] = [];
	const agyAcpBin = process.env.AGY_ACP_BIN?.trim();
	if (agyAcpBin) {
		candidates.push(agyAcpBin);
	}

	if (Platform.isWin) {
		const localAppData =
			process.env.LOCALAPPDATA ?? join(home(), "AppData", "Local");
		candidates.push(
			join(localAppData, "antigravity", "bin", ANTIGRAVITY_CLI_EXE),
			join(home(), ".local", "bin", ANTIGRAVITY_CLI_EXE),
		);
	} else {
		candidates.push(
			join(home(), ".local", "bin", ANTIGRAVITY_CLI_NAME),
			join("/opt", "homebrew", "bin", ANTIGRAVITY_CLI_NAME),
			join("/usr", "local", "bin", ANTIGRAVITY_CLI_NAME),
		);
	}

	return [...new Set(candidates)];
}

/** Default CLI path shown in settings before auto-detect runs. */
export function getDefaultAntigravityCliPath(): string {
	return getAntigravityCliCandidates()[0] ?? getAntigravityCliFilename();
}

async function isExecutableBinary(path: string): Promise<boolean> {
	try {
		const st = await stat(path);
		if (!st.isFile()) return false;
		await access(path, constants.X_OK);
		return true;
	} catch {
		try {
			const st = await stat(path);
			return st.isFile();
		} catch {
			return false;
		}
	}
}

/** Resolve the first existing unified `agy` CLI binary from platform candidates. */
export async function resolveAntigravityCliPath(): Promise<string | null> {
	for (const candidate of getAntigravityCliCandidates()) {
		if (await isExecutableBinary(candidate)) {
			return candidate;
		}
	}
	return null;
}

/** Resolve a configured path, or fall back to platform auto-detect for `agy`. */
export async function resolveAntigravityCliForSpawn(
	configuredPath: string,
): Promise<string | null> {
	const trimmed = configuredPath.trim();
	if (trimmed.length > 0 && (await isExecutableBinary(trimmed))) {
		return trimmed;
	}
	return resolveAntigravityCliPath();
}

export function hasGeminiApiKey(
	env: Record<string, string> | undefined,
): boolean {
	return Boolean(
		env?.GEMINI_API_KEY?.trim() || process.env.GEMINI_API_KEY?.trim(),
	);
}

/** Antigravity CLI config root (~/.gemini/ — not ~/.antigravity/). */
export function getAntigravityGeminiConfigDir(): string {
	return join(home(), ".gemini");
}

export function getAntigravityCliSettingsPath(): string {
	return join(home(), ".gemini", "antigravity-cli", "settings.json");
}

export function getAntigravityOAuthTokenPath(): string {
	return join(
		home(),
		".gemini",
		"antigravity-cli",
		"antigravity-oauth-token",
	);
}

/** Official ACP OAuth store (~/.gemini/antigravity-acp/). */
export function getAntigravityAcpDir(): string {
	return join(home(), ".gemini", "antigravity-acp");
}

export function getAntigravityAcpSettingsPath(): string {
	return join(getAntigravityAcpDir(), "settings.json");
}

export function getAntigravityAcpTokenPath(): string {
	return join(getAntigravityAcpDir(), "acp_token.json");
}

export function getAntigravityMcpConfigPath(): string {
	return join(home(), ".gemini", "config", "mcp_config.json");
}
