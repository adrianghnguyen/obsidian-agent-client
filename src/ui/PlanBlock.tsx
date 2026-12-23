import * as React from "react";
import type { MessageContent } from "../types/chat";
import type AgentClientPlugin from "../plugin";
import { LucideIcon } from "./shared/IconButton";
import { MarkdownRenderer } from "./shared/MarkdownRenderer";

interface PlanBlockProps {
	content: Extract<MessageContent, { type: "plan" }>;
	plugin: AgentClientPlugin;
}

function fileUriToPath(uri: string): string {
	if (!uri.startsWith("file://")) return uri;
	try {
		const url = new URL(uri);
		let pathname = decodeURIComponent(url.pathname);
		// On Windows, URL pathnames look like `/C:/foo/bar`
		if (/^\/[a-zA-Z]:\//.test(pathname)) {
			pathname = pathname.slice(1);
		}
		return pathname;
	} catch {
		return uri;
	}
}

export function PlanBlock({ content, plugin }: PlanBlockProps) {
	const showEmojis = plugin.settings.displaySettings.showEmojis;
	const kind = content.kind ?? "items";

	if (kind === "markdown") {
		return (
			<div className="agent-client-message-plan agent-client-message-plan-markdown">
				<div className="agent-client-message-plan-title">
					{showEmojis && (
						<LucideIcon
							name="list-checks"
							className="agent-client-message-plan-label-icon"
						/>
					)}
					Plan
				</div>
				{content.markdown && (
					<div className="agent-client-message-plan-markdown-body">
						<MarkdownRenderer
							text={content.markdown}
							plugin={plugin}
						/>
					</div>
				)}
			</div>
		);
	}

	if (kind === "file") {
		const uri = content.uri ?? "";
		const displayPath = fileUriToPath(uri);
		const fileName = displayPath.split(/[\\/]/).pop() || displayPath;
		const adapter = plugin.app.vault.adapter;
		const basePath =
			"basePath" in adapter && typeof adapter.basePath === "string"
				? adapter.basePath.replace(/\\/g, "/").replace(/\/+$/, "")
				: null;
		const normalizedFile = displayPath.replace(/\\/g, "/");
		const vaultRelative =
			basePath &&
			normalizedFile.toLowerCase().startsWith(basePath.toLowerCase() + "/")
				? normalizedFile
						.slice(basePath.length + 1)
						.replace(/\/+/g, "/")
						.replace(/^\/+/, "")
				: null;

		return (
			<div className="agent-client-message-plan agent-client-message-plan-file">
				<div className="agent-client-message-plan-title">
					{showEmojis && (
						<LucideIcon
							name="list-checks"
							className="agent-client-message-plan-label-icon"
						/>
					)}
					Plan
				</div>
				{vaultRelative ? (
					<button
						type="button"
						className="agent-client-message-plan-file-link"
						title={displayPath}
						onClick={() => {
							void plugin.app.workspace.openLinkText(
								vaultRelative,
								"",
							);
						}}
					>
						{showEmojis && (
							<LucideIcon
								name="file-text"
								className="agent-client-message-plan-file-icon"
							/>
						)}
						<span>{fileName}</span>
					</button>
				) : (
					<div
						className="agent-client-message-plan-file-path"
						title={uri}
					>
						{showEmojis && (
							<LucideIcon
								name="file-text"
								className="agent-client-message-plan-file-icon"
							/>
						)}
						<span>{displayPath}</span>
					</div>
				)}
			</div>
		);
	}

	const entries = content.entries ?? [];
	const completedCount = entries.filter(
		(entry) => entry.status === "completed",
	).length;

	return (
		<div className="agent-client-message-plan">
			<div className="agent-client-message-plan-title">
				{showEmojis && (
					<LucideIcon
						name="list-checks"
						className="agent-client-message-plan-label-icon"
					/>
				)}
				<span>Plan</span>
				{entries.length > 0 && (
					<span className="agent-client-message-plan-progress">
						{completedCount}/{entries.length}
					</span>
				)}
			</div>
			{entries.map((entry, idx) => (
				<div
					key={idx}
					className={`agent-client-message-plan-entry agent-client-plan-status-${entry.status}`}
				>
					{showEmojis && (
						<span
							className={`agent-client-message-plan-entry-icon agent-client-status-${entry.status}`}
						>
							<LucideIcon
								name={
									entry.status === "completed"
										? "check"
										: entry.status === "in_progress"
											? "loader"
											: "circle"
								}
							/>
						</span>
					)}{" "}
					{entry.content}
				</div>
			))}
		</div>
	);
}
