import {
	ANTIGRAVITY_CONNECTING_COPY,
	ANTIGRAVITY_PRESET_ID,
} from "../harnesses/antigravity";
import { formatElapsedDuration } from "../utils/format-elapsed-duration";

export interface HarnessConnectingEmptyStateInput {
	agentId: string;
	agentLabel: string;
	elapsedMs: number;
}

export interface HarnessConnectingBannerInput
	extends HarnessConnectingEmptyStateInput {
	queuedCount: number;
}

/** Empty-state copy while the harness is connecting, with live elapsed suffix. */
export function formatHarnessConnectingEmptyState(
	input: HarnessConnectingEmptyStateInput,
): string {
	const base =
		input.agentId === ANTIGRAVITY_PRESET_ID
			? ANTIGRAVITY_CONNECTING_COPY
			: `Connecting to ${input.agentLabel}...`;
	return `${base} (${formatElapsedDuration(input.elapsedMs)})`;
}

/**
 * Compact status banner shown above the composer when a chat already has
 * visible messages (e.g. a forked transcript) or queued submits while the
 * underlying ACP session is still booting.
 */
export function formatHarnessConnectingBanner(
	input: HarnessConnectingBannerInput,
): string {
	const base = formatHarnessConnectingEmptyState(input);
	if (input.queuedCount > 0) {
		const noun = input.queuedCount === 1 ? "message" : "messages";
		return `${base} — ${input.queuedCount} ${noun} queued until ready`;
	}
	return `${base} — messages sent now will be queued`;
}
