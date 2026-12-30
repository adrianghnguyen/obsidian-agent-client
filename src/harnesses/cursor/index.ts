import { Platform } from "obsidian";
import type { ProcessError } from "../../types/errors";
import { defineHarness } from "../shared/define-harness";
import type {
	ConnectionErrorCard,
	ConnectionErrorContext,
	HealthContext,
	HealthReport,
} from "../shared/types";
import { checkCursorCliUpdate, parseCursorVersion } from "../shared/update-check";
import {
	enrichCursorProcessError,
	resolveCursorEndpoint,
} from "./connection-errors";
import { checkCursorCliHealth, getCursorCliVersion } from "./health";
import { CURSOR_PRESET_ID, cursorPreset } from "./preset";
import { cursorSessionAuthPolicy } from "./session-auth";

export { CURSOR_PRESET_ID, CURSOR_SESSION_AUTH_METHOD, cursorPreset } from "./preset";
export {
	checkCursorCliHealth,
	getCursorCliVersion,
	hasCursorApiKey,
	isCursorCliSignedIn,
	isCursorStatusAuthenticated,
} from "./health";
export { cursorSessionAuthPolicy } from "./session-auth";
export {
	isCursorAgent,
	resolveCursorEndpoint,
	enrichCursorErrorInfo,
	enrichCursorProcessError,
} from "./connection-errors";

async function healthCheck(ctx: HealthContext): Promise<HealthReport> {
	const result = await checkCursorCliHealth({
		command: ctx.command ?? "agent",
		args: ctx.args && ctx.args.length > 0 ? [...ctx.args] : ["acp"],
		wslMode: ctx.wslMode ?? false,
		wslDistribution: ctx.wslDistribution,
		env: ctx.env,
	});
	return {
		ok: result.state === "ok",
		message: result.summary,
		summary: result.summary,
		checks: result.checks.map((c) => ({ ok: c.ok, message: c.message })),
	};
}

function mapConnectionError(
	err: ProcessError,
	ctx: ConnectionErrorContext = {},
): ConnectionErrorCard | null {
	if (err.agentId !== CURSOR_PRESET_ID) {
		return null;
	}
	const args = ctx.args && ctx.args.length > 0 ? [...ctx.args] : ["acp"];
	const enriched = enrichCursorProcessError(err, {
		command: ctx.command ?? "agent",
		args,
		endpoint: resolveCursorEndpoint(args, ctx.env),
		stderr: ctx.stderr,
		errorMessage: err.message,
		exitCode: err.exitCode,
		errorCode: err.errorCode,
	});
	return {
		title: enriched.title,
		body: enriched.message,
		suggestion: enriched.suggestion,
		link: enriched.link,
	};
}

export const cursorHarness = defineHarness(cursorPreset, {
	healthCheck,
	mapConnectionError,
	sessionAuthPolicy: cursorSessionAuthPolicy,
	updateCheck: {
		kind: "install-script",
		installCommand: "agent update",
		check: (ctx) =>
			checkCursorCliUpdate(
				ctx,
				async (probeCtx) => {
					const raw = await getCursorCliVersion({
						command: probeCtx.command ?? "agent",
						args:
							probeCtx.args && probeCtx.args.length > 0
								? [...probeCtx.args]
								: ["acp"],
						wslMode: probeCtx.wslMode ?? false,
						wslDistribution: probeCtx.wslDistribution,
						env: probeCtx.env,
					});
					return raw ? parseCursorVersion(raw) : null;
				},
				Platform.isWin && !ctx.wslMode,
			),
	},
	docs: { page: "cursor" },
});
