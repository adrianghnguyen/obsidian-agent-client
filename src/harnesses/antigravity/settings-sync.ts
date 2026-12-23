/**
 * Sync Antigravity's `useG1Credits` flag from synced plugin settings
 * into the local ACP settings file (~/.gemini/antigravity-acp/settings.json).
 *
 * Only updates an existing valid JSON object so it never creates a stub file
 * before OAuth login (which would confuse auth detection in auth.ts).
 */

import { access, readFile, writeFile } from "fs/promises";
import { constants } from "fs";
import { getAntigravityAcpSettingsPath } from "./paths";

export type AntigravityUseG1CreditsSyncResult =
	| "updated"
	| "unchanged"
	| "missing"
	| "invalid";

export interface AntigravitySettingsSyncIo {
	fileExists(path: string): Promise<boolean>;
	readText(path: string): Promise<string>;
	writeText(path: string, content: string): Promise<void>;
}

export function defaultAntigravitySettingsSyncIo(): AntigravitySettingsSyncIo {
	return {
		fileExists: async (path: string) => {
			try {
				await access(path, constants.F_OK);
				return true;
			} catch {
				return false;
			}
		},
		readText: (path: string) => readFile(path, "utf8"),
		writeText: (path: string, content: string) =>
			writeFile(path, content, "utf8"),
	};
}

/**
 * Merge `"useG1Credits": enabled` into ~/.gemini/antigravity-acp/settings.json.
 * Returns whether the file was updated, already matched, missing, or invalid JSON.
 */
export async function syncAntigravityUseG1Credits(
	enabled: boolean,
	io: AntigravitySettingsSyncIo = defaultAntigravitySettingsSyncIo(),
	settingsPath: string = getAntigravityAcpSettingsPath(),
): Promise<AntigravityUseG1CreditsSyncResult> {
	if (!(await io.fileExists(settingsPath))) {
		return "missing";
	}

	let parsed: unknown;
	try {
		const raw = await io.readText(settingsPath);
		parsed = JSON.parse(raw);
	} catch {
		return "invalid";
	}

	if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
		return "invalid";
	}

	const settings = parsed as Record<string, unknown>;
	if (settings.useG1Credits === enabled) {
		return "unchanged";
	}

	const next = { ...settings, useG1Credits: enabled };
	await io.writeText(settingsPath, `${JSON.stringify(next, null, 2)}\n`);
	return "updated";
}
