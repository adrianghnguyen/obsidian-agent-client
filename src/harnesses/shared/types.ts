import type { OverlayVariant, ProcessError } from "../../types/errors";
import type { PresetAgentDefinition } from "./preset-types";

/** Optional vendor ACP extension registered at AcpClient init (future slot). */
export interface VendorAcpExtension {
	readonly id: string;
}

/** Extract display command from tool rawInput (future slot). */
export interface TraceCommandExtractor {
	readonly harnessId: string;
	extract(rawInput: unknown): string | null;
}

export interface HealthContext {
	readonly agentId: string;
	readonly command?: string;
	readonly args?: readonly string[];
	readonly wslMode?: boolean;
	readonly wslDistribution?: string;
	readonly env?: Record<string, string>;
}

/** Spawn settings passed when resolving session authenticate (Cursor CLI probes). */
export type HarnessSessionOpenContext = Pick<
	HealthContext,
	"command" | "args" | "wslMode" | "wslDistribution" | "env"
>;

/** How this harness may call ACP authenticate before session/new. */
export type HarnessSessionAuthPolicy =
	| { readonly kind: "none" }
	| {
			readonly kind: "conditional";
			readonly methodId: string;
			readonly credentialsReady: (
				ctx: HarnessSessionOpenContext,
			) => boolean | Promise<boolean>;
			readonly retryOnSessionError?: (
				error: unknown,
				ctx: HarnessSessionOpenContext,
			) => boolean | Promise<boolean>;
			/** When true, auth retry after session/new failure is deferred to UI (no silent authenticate). */
			readonly deferAuthRetry?: boolean;
	  };

export interface HealthCheckItem {
	readonly ok: boolean;
	readonly message: string;
}

export interface HealthReport {
	readonly ok: boolean;
	readonly message?: string;
	readonly summary?: string;
	readonly checks?: readonly HealthCheckItem[];
}

export interface ConnectionErrorContext {
	readonly command?: string;
	readonly args?: readonly string[];
	readonly env?: Record<string, string>;
	readonly stderr?: string;
}

export interface ConnectionErrorCard {
	readonly title: string;
	readonly body: string;
	readonly suggestion?: string;
	readonly link?: { text: string; url: string };
}

export interface PackageUpdateRule {
	readonly packageName: string;
}

export type HarnessUpdateCheckKind =
	| "npm"
	| "release-json"
	| "install-script";

export interface HarnessUpdateNotification {
	/** Visual variant for the overlay */
	variant: OverlayVariant;
	/** Short notification title */
	title: string;
	/** Detailed notification message */
	message: string;
	/** Actionable suggestion (e.g., `agy update` or npm command) */
	suggestion?: string;
	/** Optional external link rendered as an actionable anchor (e.g. release notes). */
	link?: { text: string; url: string };
}

export interface HarnessUpdateCheckContext {
	readonly agentId: string;
	readonly agentInfo?: { name?: string; version?: string };
	readonly command?: string;
	readonly args?: readonly string[];
	readonly wslMode?: boolean;
	readonly wslDistribution?: string;
	readonly env?: Record<string, string>;
}

/** Strategy used by a harness to detect and report CLI/adapter updates. */
export interface HarnessUpdateCheck {
	readonly kind: HarnessUpdateCheckKind;
	/** Update command shown in the banner (e.g. `agy update`). */
	readonly installCommand: string;
	/** Return a notification when an update is available, or null otherwise. */
	readonly check: (
		ctx: HarnessUpdateCheckContext,
	) => Promise<HarnessUpdateNotification | null>;
}

export interface AgentNotice {
	readonly id: string;
	readonly message: string;
}

export interface HarnessDocsManifest {
	readonly page: string;
}

/**
 * One first-class harness module: preset row plus optional extension slots.
 * Shared chat/ACP/session code reads only what it needs; empty slots are no-ops.
 */
export interface HarnessDefinition {
	readonly preset: PresetAgentDefinition;
	readonly vendorAcp?: readonly VendorAcpExtension[];
	readonly traceAdapters?: readonly TraceCommandExtractor[];
	readonly healthCheck?: (ctx: HealthContext) => Promise<HealthReport>;
	readonly mapConnectionError?: (
		err: ProcessError,
		ctx?: ConnectionErrorContext,
	) => ConnectionErrorCard | null;
	/** Required: declares when pre-session ACP authenticate may run. */
	readonly sessionAuthPolicy: HarnessSessionAuthPolicy;
	/** Strategy for checking newer CLI/adapter releases. */
	readonly updateCheck?: HarnessUpdateCheck;
	readonly updateRules?: readonly PackageUpdateRule[];
	readonly notices?: readonly AgentNotice[];
	readonly docs?: HarnessDocsManifest;
}
