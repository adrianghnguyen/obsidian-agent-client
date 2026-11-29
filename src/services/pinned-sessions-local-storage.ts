/**
 * Per-device pinned session storage.
 *
 * Session transcripts (`sessions/{id}.json`), ACP harness state, and `cwd`
 * live on the local computer. Storing `pinned` inside synced `data.json`
 * would cause another device to reopen ghost tabs via Obsidian Sync.
 *
 * Pinned session records live in vault- and device-scoped localStorage
 * (Obsidian loadLocalStorage / saveLocalStorage), and `pinned` is stripped
 * from `savedSessions` whenever `data.json` is written.
 */

import type { SavedSessionInfo } from "../types/session";
import type { FloatingWindowLocalStorageAccess } from "./floating-window-local-storage";
import { obj } from "./settings-normalizer";

/** Vault- and device-scoped localStorage key (namespaced by Obsidian). */
export const PINNED_SESSIONS_LOCAL_KEY = "pinned-sessions-v1";

interface PinnedSessionsLocalPayload {
	version: 1;
	sessions: SavedSessionInfo[];
}

function normalizePinnedSessionEntry(raw: unknown): SavedSessionInfo | null {
	const o = obj(raw);
	if (!o) return null;

	const sessionId =
		typeof o.sessionId === "string" ? o.sessionId.trim() : "";
	const agentId = typeof o.agentId === "string" ? o.agentId.trim() : "";
	if (!sessionId || !agentId) return null;

	const entry: SavedSessionInfo = {
		sessionId,
		agentId,
		cwd: typeof o.cwd === "string" ? o.cwd : "",
		createdAt: typeof o.createdAt === "string" ? o.createdAt : "",
		updatedAt: typeof o.updatedAt === "string" ? o.updatedAt : "",
		pinned: true,
	};

	if (typeof o.title === "string") {
		entry.title = o.title;
	}
	if (typeof o.embedId === "string" && o.embedId.trim()) {
		entry.embedId = o.embedId;
	}
	if (o.pendingForkContext === true) {
		entry.pendingForkContext = true;
	}

	return entry;
}

function dedupePinnedEntries(sessions: SavedSessionInfo[]): SavedSessionInfo[] {
	const seen = new Set<string>();
	const result: SavedSessionInfo[] = [];
	for (const s of sessions) {
		if (!s.sessionId || seen.has(s.sessionId)) continue;
		seen.add(s.sessionId);
		result.push(s);
	}
	return result;
}

/**
 * Parse the localStorage payload for pinned sessions.
 * Returns null when the key has never been initialized (or is malformed).
 */
export function parsePinnedSessionsLocal(
	raw: unknown,
): SavedSessionInfo[] | null {
	const o = obj(raw);
	if (!o || !Array.isArray(o.sessions)) return null;

	const parsed: SavedSessionInfo[] = [];
	for (const item of o.sessions) {
		const entry = normalizePinnedSessionEntry(item);
		if (entry) parsed.push(entry);
	}
	return dedupePinnedEntries(parsed);
}

export function readPinnedSessionsLocal(
	access: FloatingWindowLocalStorageAccess,
): SavedSessionInfo[] | null {
	return parsePinnedSessionsLocal(access.load(PINNED_SESSIONS_LOCAL_KEY));
}

export function writePinnedSessionsLocal(
	access: FloatingWindowLocalStorageAccess,
	sessions: SavedSessionInfo[],
): void {
	const pinned: SavedSessionInfo[] = [];
	for (const s of sessions) {
		if (s.pinned !== true) continue;
		const normalized = normalizePinnedSessionEntry(s);
		if (normalized) pinned.push(normalized);
	}
	const payload: PinnedSessionsLocalPayload = {
		version: 1,
		sessions: dedupePinnedEntries(pinned),
	};
	access.save(PINNED_SESSIONS_LOCAL_KEY, payload);
}

/**
 * Strip `pinned` from every savedSessions entry so `data.json` never syncs
 * device-local pins to other computers.
 */
export function stripPinnedFromSavedSessions(
	sessions: SavedSessionInfo[],
): SavedSessionInfo[] {
	if (!sessions.some((s) => "pinned" in s)) {
		return sessions;
	}
	return sessions.map((s) => {
		if (!("pinned" in s)) return s;
		const copy = { ...s };
		delete copy.pinned;
		return copy;
	});
}

/**
 * Merge synced `savedSessions` with this device's local pins.
 * Synced `pinned` flags are ignored; local pins apply `pinned: true` onto
 * matching rows and preserve locally-pinned rows even if another device
 * evicted them from synced `savedSessions`.
 */
export function overlayPinnedSessions(args: {
	syncedSessions: SavedSessionInfo[];
	localPinned: SavedSessionInfo[];
}): SavedSessionInfo[] {
	const stripped = stripPinnedFromSavedSessions(args.syncedSessions);
	if (args.localPinned.length === 0) {
		return stripped;
	}

	const localById = new Map<string, SavedSessionInfo>();
	for (const item of args.localPinned) {
		const normalized = normalizePinnedSessionEntry(item);
		if (normalized && !localById.has(normalized.sessionId)) {
			localById.set(normalized.sessionId, normalized);
		}
	}

	const seen = new Set<string>();
	const merged = stripped.map((s) => {
		seen.add(s.sessionId);
		if (!localById.has(s.sessionId)) return s;
		return { ...s, pinned: true as const };
	});

	const missingLocal: SavedSessionInfo[] = [];
	for (const [sessionId, localRow] of localById) {
		if (!seen.has(sessionId)) {
			missingLocal.push(localRow);
		}
	}

	return missingLocal.length > 0 ? [...missingLocal, ...merged] : merged;
}

/**
 * Resolve runtime `savedSessions` on plugin load.
 *
 * When this device has not initialized `PINNED_SESSIONS_LOCAL_KEY` yet,
 * any legacy `pinned: true` entries in `data.json` are migrated to local
 * storage ONLY when a local transcript file exists on this device — so pins
 * synced from another machine never become ghost sessions here.
 */
export async function resolvePinnedSessionsOnLoad(args: {
	syncedSessions: SavedSessionInfo[];
	localPinned: SavedSessionInfo[] | null;
	hasLocalTranscript: (sessionId: string) => Promise<boolean> | boolean;
}): Promise<{
	sessions: SavedSessionInfo[];
	seedLocal: SavedSessionInfo[] | null;
	migratedLegacyCount: number;
}> {
	if (args.localPinned !== null) {
		return {
			sessions: overlayPinnedSessions({
				syncedSessions: args.syncedSessions,
				localPinned: args.localPinned,
			}),
			seedLocal: null,
			migratedLegacyCount: 0,
		};
	}

	const migrated: SavedSessionInfo[] = [];
	for (const s of args.syncedSessions) {
		if (s.pinned !== true) continue;
		if (!(await args.hasLocalTranscript(s.sessionId))) continue;
		const normalized = normalizePinnedSessionEntry(s);
		if (normalized) migrated.push(normalized);
	}
	const deduped = dedupePinnedEntries(migrated);

	return {
		sessions: overlayPinnedSessions({
			syncedSessions: args.syncedSessions,
			localPinned: deduped,
		}),
		seedLocal: deduped,
		migratedLegacyCount: deduped.length,
	};
}
