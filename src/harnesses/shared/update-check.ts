/**
 * Shared update-check helpers for harness modules.
 *
 * Keeps network parsing, semver/date comparisons, and TTL caching in one
 * place with zero circular dependency on `harnesses/index.ts`.
 */

import { requestUrl } from "obsidian";
import * as semver from "semver";
import type {
	HarnessUpdateCheckContext,
	HarnessUpdateNotification,
} from "./types";

const CACHE_TTL_MS = 60 * 60 * 1000;

export const ANTIGRAVITY_RELEASES_URL =
	"https://antigravity.google/api/releases.json";
export const ANTIGRAVITY_DOCS_ORIGIN = "https://antigravity.google";

export const CURSOR_INSTALL_URL_WIN = "https://cursor.com/install?win32=true";
export const CURSOR_INSTALL_URL_POSIX = "https://cursor.com/install";

interface CacheEntry<T> {
	value: T;
	expiresAt: number;
}

const valueCache = new Map<string, CacheEntry<unknown>>();
const inFlightCache = new Map<string, Promise<unknown>>();

/** Clear cached remote update checks and in-flight requests (used in tests). */
export function resetHarnessUpdateCheckCaches(): void {
	valueCache.clear();
	inFlightCache.clear();
}

/**
 * Cache successful non-null results for `ttlMs`. Rejections and `null`
 * results are not cached so transient network issues recover on retry.
 */
async function fetchWithTtlCache<T>(
	key: string,
	fetcher: () => Promise<T | null>,
	ttlMs = CACHE_TTL_MS,
): Promise<T | null> {
	const now = Date.now();
	const cached = valueCache.get(key) as CacheEntry<T> | undefined;
	if (cached && cached.expiresAt > now) {
		return cached.value;
	}

	const existing = inFlightCache.get(key) as Promise<T | null> | undefined;
	if (existing) {
		return existing;
	}

	const promise = (async () => {
		try {
			const value = await fetcher();
			if (value !== null) {
				valueCache.set(key, { value, expiresAt: Date.now() + ttlMs });
			}
			return value;
		} finally {
			inFlightCache.delete(key);
		}
	})();

	inFlightCache.set(key, promise);
	return promise;
}

// ============================================================================
// npm packages (Claude Code, Codex)
// ============================================================================

/** Fetch the latest published version of an npm package (TTL-cached). */
export async function fetchLatestNpmVersion(
	packageName: string,
): Promise<string | null> {
	return fetchWithTtlCache(`npm:${packageName}`, async () => {
		const response = await requestUrl({
			url: `https://registry.npmjs.org/${packageName}/latest`,
		});
		const data = response.json as { version?: string };
		return data.version ? (semver.clean(data.version) ?? null) : null;
	});
}

/** Check an npm-distributed ACP adapter against the npm registry. */
export async function checkNpmPackageUpdate(
	packageName: string,
	currentVersion: string | undefined,
): Promise<HarnessUpdateNotification | null> {
	if (!currentVersion || !semver.valid(currentVersion)) {
		return null;
	}
	try {
		const latestVersion = await fetchLatestNpmVersion(packageName);
		if (latestVersion && semver.gt(latestVersion, currentVersion)) {
			return {
				variant: "info",
				title: "Agent Update Available",
				message: `${packageName}: ${currentVersion} → ${latestVersion}.\nRun the following in your terminal:`,
				suggestion: `npm install -g ${packageName}@latest`,
			};
		}
	} catch {
		// Silently ignore network errors — update check is best-effort
	}
	return null;
}

// ============================================================================
// Antigravity CLI (`agy`)
// ============================================================================

export interface AntigravityLatestRelease {
	version: string;
	changelogUrl?: string;
}

function sanitizeAntigravityUrl(raw: unknown): string | undefined {
	if (typeof raw !== "string") return undefined;
	const trimmed = raw.trim();
	if (!trimmed) return undefined;
	try {
		const resolved = trimmed.startsWith("/")
			? new URL(trimmed, ANTIGRAVITY_DOCS_ORIGIN)
			: new URL(trimmed);
		if (
			resolved.protocol !== "https:" ||
			resolved.origin !== ANTIGRAVITY_DOCS_ORIGIN
		) {
			return undefined;
		}
		return resolved.toString();
	} catch {
		return undefined;
	}
}

/** Parse `latest.cli` from Antigravity's public `releases.json` payload. */
export function parseAntigravityLatestRelease(
	data: unknown,
): AntigravityLatestRelease | null {
	if (!data || typeof data !== "object") return null;
	const latest = (data as { latest?: unknown }).latest;
	if (!latest || typeof latest !== "object") return null;
	const cli = (latest as { cli?: unknown }).cli;
	if (!cli || typeof cli !== "object") return null;
	const rawVersion = (cli as { version?: unknown }).version;
	if (typeof rawVersion !== "string") return null;
	const version = semver.clean(rawVersion);
	if (!version) return null;
	const changelogUrl = sanitizeAntigravityUrl(
		(cli as { url?: unknown }).url,
	);
	return changelogUrl ? { version, changelogUrl } : { version };
}

/** Fetch the latest Antigravity CLI release metadata (TTL-cached). */
export async function fetchLatestAntigravityRelease(): Promise<AntigravityLatestRelease | null> {
	return fetchWithTtlCache("antigravity:cli", async () => {
		const response = await requestUrl({ url: ANTIGRAVITY_RELEASES_URL });
		return parseAntigravityLatestRelease(response.json);
	});
}

/** Check Antigravity CLI (`agy`) against `antigravity.google/api/releases.json`. */
export async function checkAntigravityCliUpdate(
	ctx: HarnessUpdateCheckContext,
): Promise<HarnessUpdateNotification | null> {
	const currentVersion = ctx.agentInfo?.version
		? semver.clean(ctx.agentInfo.version)
		: null;
	if (!currentVersion) {
		return null;
	}
	try {
		const latest = await fetchLatestAntigravityRelease();
		if (latest && semver.gt(latest.version, currentVersion)) {
			const notification: HarnessUpdateNotification = {
				variant: "info",
				title: "Agent Update Available",
				message: `Antigravity CLI: ${currentVersion} → ${latest.version}.\nRun the following in your terminal:`,
				suggestion: "agy update",
			};
			if (latest.changelogUrl) {
				notification.link = {
					text: "Release notes",
					url: latest.changelogUrl,
				};
			}
			return notification;
		}
	} catch {
		// Silently ignore network errors — update check is best-effort
	}
	return null;
}

// ============================================================================
// Cursor CLI (`agent`)
// ============================================================================

const CURSOR_VERSION_PATTERN = /\b(\d{4}\.\d{2}\.\d{2})-([a-f0-9]+)\b/i;

/** Extract Cursor CLI version (`YYYY.MM.DD-<sha>`) from an install script or CLI output. */
export function parseCursorVersion(text: string): string | null {
	const downloadMatch =
		/downloads\.cursor\.com\/lab\/(\d{4}\.\d{2}\.\d{2}-[a-f0-9]+)\//i.exec(
			text,
		);
	if (downloadMatch) {
		return downloadMatch[1];
	}
	const genericMatch = CURSOR_VERSION_PATTERN.exec(text);
	return genericMatch ? `${genericMatch[1]}-${genericMatch[2]}` : null;
}

/**
 * True when `latestVersion` has a strictly newer `YYYY.MM.DD` build date
 * than `currentVersion`. Same-date builds or unparseable strings return false
 * so downgrades and unrelated text never trigger noisy banners.
 */
export function isCursorVersionNewer(
	currentVersion: string,
	latestVersion: string,
): boolean {
	const curMatch = /^(\d{4}\.\d{2}\.\d{2})-([a-f0-9]+)$/i.exec(
		currentVersion.trim(),
	);
	const latMatch = /^(\d{4}\.\d{2}\.\d{2})-([a-f0-9]+)$/i.exec(
		latestVersion.trim(),
	);
	if (!curMatch || !latMatch) {
		return false;
	}
	return latMatch[1] > curMatch[1];
}

/** Fetch the latest Cursor CLI version from Cursor's install script (TTL-cached). */
export async function fetchLatestCursorVersion(
	useWindowsScript: boolean,
): Promise<string | null> {
	const url = useWindowsScript
		? CURSOR_INSTALL_URL_WIN
		: CURSOR_INSTALL_URL_POSIX;
	return fetchWithTtlCache(`cursor:${useWindowsScript ? "win" : "posix"}`, async () => {
		const response = await requestUrl({
			url,
			headers: {
				// cursor.com/install serves an HTML marketing page to Chromium/Electron UAs.
				"User-Agent": useWindowsScript
					? "WindowsPowerShell/5.1"
					: "curl/8.0",
				Accept: "text/plain",
			},
		});
		const body =
			typeof response.text === "string"
				? response.text
				: "";
		return parseCursorVersion(body);
	});
}

/** Check Cursor CLI (`agent`) against Cursor's published install script version. */
export async function checkCursorCliUpdate(
	ctx: HarnessUpdateCheckContext,
	resolveInstalledVersion: (
		ctx: HarnessUpdateCheckContext,
	) => Promise<string | null>,
	useWindowsScript: boolean,
): Promise<HarnessUpdateNotification | null> {
	try {
		const reported = ctx.agentInfo?.version
			? parseCursorVersion(ctx.agentInfo.version)
			: null;
		const currentVersion = reported ?? (await resolveInstalledVersion(ctx));
		if (!currentVersion) {
			return null;
		}
		const latestVersion = await fetchLatestCursorVersion(useWindowsScript);
		if (
			latestVersion &&
			isCursorVersionNewer(currentVersion, latestVersion)
		) {
			return {
				variant: "info",
				title: "Agent Update Available",
				message: `Cursor CLI: ${currentVersion} → ${latestVersion}.\nRun the following in your terminal:`,
				suggestion: "agent update",
			};
		}
	} catch {
		// Silently ignore network/probe errors — update check is best-effort
	}
	return null;
}
