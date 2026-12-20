import * as React from "react";
import { useRef, useEffect } from "react";
import { setIcon } from "obsidian";
import { useHarnessBootElapsed } from "../../hooks/useHarnessBootElapsed";
import { formatHarnessConnectingBanner } from "../../services/harness-connecting-message";

export interface SessionConnectingBannerProps {
	/** Whether the banner should be visible (session still booting). */
	visible: boolean;
	agentId: string;
	agentLabel: string;
	/** Epoch ms when the current harness boot started (`session.createdAt`). */
	bootStartedAtMs: number;
	/** Number of composer submits currently queued behind boot. */
	queuedCount: number;
}

/**
 * Compact, reusable status banner shown while a session is still booting
 * (e.g. a forked chat with its transcript already visible, or a small modal
 * queuing messages behind a cold harness start).
 */
export function SessionConnectingBanner({
	visible,
	agentId,
	agentLabel,
	bootStartedAtMs,
	queuedCount,
}: SessionConnectingBannerProps) {
	const iconRef = useRef<HTMLSpanElement>(null);
	const elapsedMs = useHarnessBootElapsed(
		visible,
		visible ? bootStartedAtMs : null,
	);

	useEffect(() => {
		if (visible && iconRef.current) {
			setIcon(iconRef.current, "loader-2");
		}
	}, [visible]);

	if (!visible) return null;

	const text = formatHarnessConnectingBanner({
		agentId,
		agentLabel,
		elapsedMs,
		queuedCount,
	});

	return (
		<div
			className="agent-client-session-connecting-banner"
			role="status"
			aria-live="polite"
		>
			<span
				ref={iconRef}
				className="agent-client-session-connecting-icon"
				aria-hidden="true"
			/>
			<span className="agent-client-session-connecting-text">{text}</span>
		</div>
	);
}
