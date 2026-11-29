import { describe, it, expect, beforeEach } from "vitest";
import type { SavedSessionInfo } from "../src/types/session";
import type { FloatingWindowLocalStorageAccess } from "../src/services/floating-window-local-storage";
import {
	PINNED_SESSIONS_LOCAL_KEY,
	overlayPinnedSessions,
	parsePinnedSessionsLocal,
	readPinnedSessionsLocal,
	resolvePinnedSessionsOnLoad,
	stripPinnedFromSavedSessions,
	writePinnedSessionsLocal,
} from "../src/services/pinned-sessions-local-storage";
import { getSessionTranscriptPath } from "../src/services/session-storage";

function createMemoryAccess(): FloatingWindowLocalStorageAccess & {
	store: Map<string, unknown>;
} {
	const store = new Map<string, unknown>();
	return {
		store,
		load: (key) => store.get(key) ?? null,
		save: (key, data) => {
			if (data === null) store.delete(key);
			else store.set(key, data);
		},
	};
}

function makeSession(
	partial: Partial<SavedSessionInfo> &
		Pick<SavedSessionInfo, "sessionId" | "agentId">,
): SavedSessionInfo {
	return {
		cwd: "/vault",
		createdAt: "2026-01-01T00:00:00.000Z",
		updatedAt: "2026-01-01T00:00:00.000Z",
		...partial,
	};
}

describe("pinned-sessions-local-storage", () => {
	let access: ReturnType<typeof createMemoryAccess>;

	beforeEach(() => {
		access = createMemoryAccess();
	});

	it("returns null before localStorage is initialized and ignores malformed payloads", () => {
		expect(readPinnedSessionsLocal(access)).toBeNull();
		expect(parsePinnedSessionsLocal(null)).toBeNull();
		expect(parsePinnedSessionsLocal("bad")).toBeNull();
		expect(parsePinnedSessionsLocal({ version: 1 })).toBeNull();
	});

	it("writes only pinned rows and clears them when unpinned", () => {
		const s1 = makeSession({
			sessionId: "s1",
			agentId: "claude",
			title: "Pinned chat",
			embedId: "blk-1",
			pendingForkContext: true,
			pinned: true,
		});
		const s2 = makeSession({
			sessionId: "s2",
			agentId: "codex",
			title: "Unpinned chat",
		});

		writePinnedSessionsLocal(access, [s1, s2, s1]);
		expect(readPinnedSessionsLocal(access)).toEqual([s1]);
		expect(access.store.get(PINNED_SESSIONS_LOCAL_KEY)).toEqual({
			version: 1,
			sessions: [s1],
		});

		writePinnedSessionsLocal(access, [s2]);
		expect(readPinnedSessionsLocal(access)).toEqual([]);
	});

	it("stripPinnedFromSavedSessions omits pinned for synced data.json without mutating inputs", () => {
		const clean = [makeSession({ sessionId: "s1", agentId: "claude" })];
		expect(stripPinnedFromSavedSessions(clean)).toBe(clean);

		const withPin = [
			makeSession({ sessionId: "s1", agentId: "claude", pinned: true }),
			makeSession({ sessionId: "s2", agentId: "codex" }),
		];
		const stripped = stripPinnedFromSavedSessions(withPin);
		expect(stripped).toEqual([
			makeSession({ sessionId: "s1", agentId: "claude" }),
			makeSession({ sessionId: "s2", agentId: "codex" }),
		]);
		expect("pinned" in stripped[0]).toBe(false);
		expect(withPin[0].pinned).toBe(true);
	});

	it("overlayPinnedSessions ignores synced pins and preserves local-only pins evicted from data.json", () => {
		const synced = [
			makeSession({
				sessionId: "remote-pin",
				agentId: "claude",
				title: "Pinned on other device",
				pinned: true,
			}),
			makeSession({
				sessionId: "shared-local-pin",
				agentId: "codex",
				title: "Fresh title from sync",
				updatedAt: "2026-06-01T00:00:00.000Z",
			}),
		];
		const localPinned = [
			makeSession({
				sessionId: "shared-local-pin",
				agentId: "codex",
				title: "Older title",
				pinned: true,
			}),
			makeSession({
				sessionId: "evicted-local-pin",
				agentId: "claude",
				title: "Evicted on other device",
				pinned: true,
			}),
		];

		const overlaid = overlayPinnedSessions({
			syncedSessions: synced,
			localPinned,
		});

		expect(overlaid.map((s) => s.sessionId)).toEqual([
			"evicted-local-pin",
			"remote-pin",
			"shared-local-pin",
		]);
		expect(overlaid.find((s) => s.sessionId === "remote-pin")?.pinned).toBeUndefined();
		expect(overlaid.find((s) => s.sessionId === "shared-local-pin")).toMatchObject({
			title: "Fresh title from sync",
			pinned: true,
		});
		expect(overlaid.find((s) => s.sessionId === "evicted-local-pin")).toMatchObject({
			title: "Evicted on other device",
			pinned: true,
		});
	});

	it("migrates legacy pins on first load only when the transcript file exists locally", async () => {
		const synced = [
			makeSession({
				sessionId: "local-owned",
				agentId: "claude",
				pinned: true,
			}),
			makeSession({
				sessionId: "other-device-ghost",
				agentId: "claude",
				pinned: true,
			}),
		];

		const result = await resolvePinnedSessionsOnLoad({
			syncedSessions: synced,
			localPinned: null,
			hasLocalTranscript: (id) => id === "local-owned",
		});

		expect(result.migratedLegacyCount).toBe(1);
		expect(result.seedLocal?.map((s) => s.sessionId)).toEqual([
			"local-owned",
		]);
		expect(
			result.sessions.find((s) => s.sessionId === "local-owned")?.pinned,
		).toBe(true);
		expect(
			result.sessions.find((s) => s.sessionId === "other-device-ghost")
				?.pinned,
		).toBeUndefined();
	});

	it("seeds empty local pins on a second device with no local transcripts so no ghost pins open", async () => {
		const synced = [
			makeSession({
				sessionId: "device-a-pin",
				agentId: "claude",
				pinned: true,
			}),
		];

		const result = await resolvePinnedSessionsOnLoad({
			syncedSessions: synced,
			localPinned: null,
			hasLocalTranscript: () => false,
		});

		expect(result.migratedLegacyCount).toBe(0);
		expect(result.seedLocal).toEqual([]);
		expect(result.sessions[0].pinned).toBeUndefined();
	});

	it("does not re-adopt synced pins after localStorage is initialized empty", async () => {
		const synced = [
			makeSession({
				sessionId: "device-a-pin",
				agentId: "claude",
				pinned: true,
			}),
		];

		const result = await resolvePinnedSessionsOnLoad({
			syncedSessions: synced,
			localPinned: [],
			hasLocalTranscript: () => true,
		});

		expect(result.seedLocal).toBeNull();
		expect(result.migratedLegacyCount).toBe(0);
		expect(result.sessions[0].pinned).toBeUndefined();
	});

	it("shares sanitized transcript path logic with SessionStorage", () => {
		expect(getSessionTranscriptPath(".vault-config", "abc/123:xyz")).toBe(
			".vault-config/plugins/agent-client/sessions/abc_123_xyz.json",
		);
	});
});
