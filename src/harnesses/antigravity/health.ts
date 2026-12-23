/**
 * Antigravity preset health checks for Settings → Agent Client.
 *
 * Probes the unified Antigravity CLI (`agy`), auth configuration, and the
 * spawn endpoint (`agy acp --process-per-session`). Does not spawn the CLI.
 */

import { access, readFile, stat } from "fs/promises";
import { constants } from "fs";
import { basename } from "path";
import { classifyAntigravityAuth, gatherAntigravityAuthSignals } from "./auth";
import {
	ANTIGRAVITY_CLI_ACP_ARGS,
	getAntigravityCliCandidates,
	getAntigravityCliFilename,
	getAntigravityMcpConfigPath,
	getDefaultAntigravityCliPath,
	resolveAntigravityCliForSpawn,
	resolveAntigravityCliPath,
} from "./paths";
import { isPortableHarnessCommand } from "../../services/harness-command-local-storage";

export type AntigravityHealthLevel = "ok" | "warning" | "error";

export interface AntigravityHealthCheck {
	id: "cli" | "auth" | "endpoint";
	label: string;
	status: AntigravityHealthLevel;
	detail: string;
	suggestion?: string;
}

export interface AntigravityHealthReport {
	overall: AntigravityHealthLevel;
	checks: AntigravityHealthCheck[];
	endpoint: string;
}

export interface AntigravityHealthOptions {
	env?: Record<string, string>;
}

function spawnProbePath(configuredPath: string): string {
	return isPortableHarnessCommand("antigravity", configuredPath)
		? ""
		: configuredPath.trim();
}

async function fileExists(path: string): Promise<boolean> {
	try {
		await access(path, constants.F_OK);
		return true;
	} catch {
		return false;
	}
}

async function resolveForHealth(configuredPath: string): Promise<string | null> {
	const explicit = spawnProbePath(configuredPath);
	if (explicit) {
		const resolved = await resolveAntigravityCliForSpawn(explicit);
		return resolved === explicit ? resolved : null;
	}
	return resolveAntigravityCliPath();
}

async function checkCli(
	configuredPath: string,
): Promise<AntigravityHealthCheck> {
	const filename = getAntigravityCliFilename();
	const resolved = await resolveForHealth(configuredPath);
	if (resolved) {
		return {
			id: "cli",
			label: "Antigravity CLI",
			status: "ok",
			detail: `Found ${basename(resolved)} at ${resolved}`,
		};
	}

	if (spawnProbePath(configuredPath)) {
		return {
			id: "cli",
			label: "Antigravity CLI",
			status: "error",
			detail: `Configured path ${configuredPath.trim()} is missing or not executable.`,
			suggestion:
				"Fix the Path or click Auto-detect. Chat probes this computer's default agy install if Path is empty.",
		};
	}

	const candidates = getAntigravityCliCandidates();
	const probed = candidates.slice(0, 3).join(", ");
	return {
		id: "cli",
		label: "Antigravity CLI",
		status: "error",
		detail: `${filename} not found. Probed: ${probed}${candidates.length > 3 ? ", …" : ""}`,
		suggestion:
			"Install the Antigravity CLI (`curl -fsSL https://antigravity.google/cli/install.sh | bash`) or run `agy update`, then click Auto-detect.",
	};
}

async function checkAuth(
	env?: Record<string, string>,
): Promise<AntigravityHealthCheck> {
	const classification = classifyAntigravityAuth(
		await gatherAntigravityAuthSignals(undefined, {
			...process.env,
			...env,
		}),
	);
	return {
		id: "auth",
		label: "Authentication",
		status: classification.health.status,
		detail: classification.health.detail,
		suggestion: classification.health.suggestion,
	};
}

async function checkEndpoint(
	configuredPath: string,
): Promise<AntigravityHealthCheck> {
	const resolved = await resolveForHealth(configuredPath);

	if (resolved) {
		return {
			id: "endpoint",
			label: "ACP endpoint",
			status: "ok",
			detail: `Spawn command: ${resolved} ${ANTIGRAVITY_CLI_ACP_ARGS.join(" ")}`,
		};
	}

	if (spawnProbePath(configuredPath)) {
		let detail = `Configured endpoint ${configuredPath.trim()} is missing or not executable.`;
		try {
			await stat(configuredPath.trim());
			detail = `Configured endpoint ${configuredPath.trim()} exists but is not executable.`;
		} catch {
			/* use missing message */
		}
		return {
			id: "endpoint",
			label: "ACP endpoint",
			status: "error",
			detail,
			suggestion:
				"Fix the Path below or click Auto-detect. Agent Client spawns `agy acp --process-per-session`.",
		};
	}

	return {
		id: "endpoint",
		label: "ACP endpoint",
		status: "warning",
		detail: `No path configured; will probe ${getDefaultAntigravityCliPath()} on connect.`,
		suggestion:
			"Leave Path empty or as `agy` to auto-detect on this computer, or click Auto-detect to save it here.",
	};
}

function overallStatus(
	checks: AntigravityHealthCheck[],
): AntigravityHealthLevel {
	if (checks.some((c) => c.status === "error")) return "error";
	if (checks.some((c) => c.status === "warning")) return "warning";
	return "ok";
}

/** Run Antigravity health checks for the settings UI. */
export async function checkAntigravityHealth(
	configuredPath: string,
	options: AntigravityHealthOptions = {},
): Promise<AntigravityHealthReport> {
	const env = options.env;
	const [cli, auth, endpoint] = await Promise.all([
		checkCli(configuredPath),
		checkAuth(env),
		checkEndpoint(configuredPath),
	]);
	const checks = [cli, auth, endpoint];
	const resolved = await resolveForHealth(configuredPath);
	return {
		overall: overallStatus(checks),
		checks,
		endpoint: resolved
			? `${resolved} ${ANTIGRAVITY_CLI_ACP_ARGS.join(" ")}`
			: configuredPath.trim() || "(unresolved)",
	};
}

/** Note shown when mcp_config.json is empty — intentional for Antigravity. */
export async function getAntigravityMcpConfigNote(): Promise<string | null> {
	const path = getAntigravityMcpConfigPath();
	if (!(await fileExists(path))) {
		return null;
	}
	try {
		const raw = await readFile(path, "utf8");
		const trimmed = raw.trim();
		if (
			trimmed === "" ||
			trimmed === "{}" ||
			trimmed === '{"mcpServers":{}}'
		) {
			return "Empty ~/.gemini/config/mcp_config.json is intentional — Antigravity manages MCP separately.";
		}
	} catch {
		return null;
	}
	return null;
}
