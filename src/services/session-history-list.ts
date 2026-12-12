/**
 * Pure helpers for Session History listing (all local harnesses).
 *
 * Opening history filters to the current vault by default; users can uncheck
 * "Show current vault only" to view sessions from other vaults/cwds.
 */

import type { SavedSessionInfo } from "../types/session";
import { compareSessionsPinnedFirst } from "./session-history-pin";

/**
 * Default for "Show current vault only" when the history modal opens.
 * True = filter to the current vault's cwd unless unchecked by the user.
 */
export const HISTORY_OPEN_FILTER_BY_VAULT_DEFAULT = true;

export function sortSavedSessionsByUpdatedAt(
	sessions: SavedSessionInfo[],
): SavedSessionInfo[] {
	return [...sessions].sort(compareSessionsPinnedFirst);
}

/**
 * Local index rows shown when Session History opens (or when the vault
 * filter checkbox changes).
 */
export function buildOpenHistoryLocalList(
	sessions: SavedSessionInfo[],
	options?: {
		filterByCurrentVault?: boolean;
		currentCwd?: string;
	},
): SavedSessionInfo[] {
	const filterByVault =
		options?.filterByCurrentVault ?? HISTORY_OPEN_FILTER_BY_VAULT_DEFAULT;
	const cwd = options?.currentCwd;
	let listed = sessions;
	if (filterByVault && cwd) {
		listed = listed.filter((s) => s.cwd === cwd);
	}
	return sortSavedSessionsByUpdatedAt(listed);
}
