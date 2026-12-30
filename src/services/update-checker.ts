/**
 * Agent Update Checker
 *
 * Checks preset agent ACP adapters and CLIs for:
 * 1. Package migration — deprecated npm packages that have been renamed
 * 2. Version updates — delegated to the harness registry's `updateCheck`
 *    strategy (npm registry, Antigravity `releases.json`, Cursor install script),
 *    falling back to `KNOWN_AGENT_PACKAGES` when called without an `agentId`.
 *
 * Pure functions (non-React). Uses Obsidian's requestUrl for network access.
 */

import * as semver from "semver";
import {
	getHarnessById,
	type HarnessUpdateCheckContext,
	type HarnessUpdateNotification,
} from "../harnesses";
import { checkNpmPackageUpdate } from "../harnesses/shared/update-check";

// ============================================================================
// Types
// ============================================================================

/**
 * Agent update notification to display in the UI.
 * Compatible with ErrorInfo shape (title/message/suggestion/link).
 */
export type AgentUpdateNotification = HarnessUpdateNotification;

export interface AgentUpdateCheckInput {
	name?: string;
	version?: string;
	agentId?: string;
	command?: string;
	args?: readonly string[];
	wslMode?: boolean;
	wslDistribution?: string;
	env?: Record<string, string>;
}

// ============================================================================
// Known Packages (fallback when caller omits agentId)
// ============================================================================

/**
 * Maps agentInfo.name → npm package name.
 * Agents may report their name with or without the npm scope prefix,
 * so we handle both forms.
 */
const KNOWN_AGENT_PACKAGES: Readonly<Record<string, string>> = {
	"@agentclientprotocol/claude-agent-acp":
		"@agentclientprotocol/claude-agent-acp",
	"codex-acp": "@agentclientprotocol/codex-acp",
	"@agentclientprotocol/codex-acp": "@agentclientprotocol/codex-acp",
};

/**
 * A deprecated adapter package and its replacement.
 *
 * `name` is the agentInfo.name the deprecated adapter reports — not always
 * the npm package name (codex-acp reports its unscoped bin name), so the
 * uninstall target is carried separately as `oldPackage`.
 */
interface DeprecationRule {
	/** agentInfo.name reported by the deprecated adapter. */
	name: string;
	/** npm package the user should uninstall. */
	oldPackage: string;
	/** npm package that replaces it. */
	replacement: string;
	/**
	 * Only versions strictly below this are deprecated. Needed when the old
	 * and new adapters report the SAME name (codex-acp kept its bin name
	 * across the package move): the old package never published this
	 * version, so the boundary tells them apart. Undefined = deprecated at
	 * every version.
	 */
	onlyBelow?: string;
}

const DEPRECATION_RULES: readonly DeprecationRule[] = [
	{
		name: "@zed-industries/claude-code-acp",
		oldPackage: "@zed-industries/claude-code-acp",
		replacement: "@agentclientprotocol/claude-agent-acp",
	},
	{
		name: "@zed-industries/claude-agent-acp",
		oldPackage: "@zed-industries/claude-agent-acp",
		replacement: "@agentclientprotocol/claude-agent-acp",
	},
	{
		// @zed-industries/codex-acp → @agentclientprotocol/codex-acp (#380).
		// Both adapters report "codex-acp"; the old package topped out at
		// 0.16.0 and never published 1.x, so < 1.0.0 identifies it.
		name: "codex-acp",
		oldPackage: "@zed-industries/codex-acp",
		replacement: "@agentclientprotocol/codex-acp",
		onlyBelow: "1.0.0",
	},
];

// ============================================================================
// Public API
// ============================================================================

/**
 * Check if the agent needs a package migration or version update.
 *
 * Priority: migration notification > harness `updateCheck` > npm name fallback.
 *
 * @returns AgentUpdateNotification if action needed, null otherwise.
 */
export async function checkAgentUpdate(
	input: AgentUpdateCheckInput,
): Promise<AgentUpdateNotification | null> {
	// 1. Check for deprecated package (migration takes priority)
	if (input.name) {
		const rule = DEPRECATION_RULES.find((r) => r.name === input.name);
		if (rule && isDeprecatedVersion(input.version, rule.onlyBelow)) {
			return {
				variant: "info",
				title: "Package Migration Required",
				message: `"${rule.oldPackage}" has been renamed to "${rule.replacement}".\nRun the following in your terminal:`,
				suggestion: `npm uninstall -g ${rule.oldPackage} && npm install -g ${rule.replacement}`,
			};
		}
	}

	// 2. Delegate to the registered harness updateCheck strategy when agentId is known
	if (input.agentId) {
		const harness = getHarnessById(input.agentId);
		if (harness?.updateCheck) {
			const ctx: HarnessUpdateCheckContext = {
				agentId: input.agentId,
				agentInfo: {
					name: input.name,
					version: input.version,
				},
				command: input.command,
				args: input.args,
				wslMode: input.wslMode,
				wslDistribution: input.wslDistribution,
				env: input.env,
			};
			try {
				return await harness.updateCheck.check(ctx);
			} catch {
				return null;
			}
		}
	}

	// 3. Fallback for callers without agentId (known npm packages by agentInfo.name)
	const npmPackage = input.name
		? KNOWN_AGENT_PACKAGES[input.name]
		: undefined;
	if (!npmPackage || !input.version) {
		return null;
	}

	return checkNpmPackageUpdate(npmPackage, input.version);
}

// ============================================================================
// Internal
// ============================================================================

/**
 * Whether a reported version falls under a rule's `onlyBelow` boundary.
 * No boundary = always deprecated. With a boundary, an absent or non-semver
 * version is NOT treated as deprecated — we only notify when the version
 * proves the adapter is the old package.
 */
function isDeprecatedVersion(
	version: string | undefined,
	onlyBelow: string | undefined,
): boolean {
	if (!onlyBelow) return true;
	return (
		version !== undefined &&
		semver.valid(version) !== null &&
		semver.lt(version, onlyBelow)
	);
}
