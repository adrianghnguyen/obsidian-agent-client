import * as React from "react";
const { useState, useEffect, useRef } = React;
import { Notice, Platform } from "obsidian";
import type AgentClientPlugin from "../plugin";
import { resolveLocalArtifactImages } from "../utils/plan-documents";
import { LucideIcon } from "./shared/IconButton";
import { MarkdownRenderer } from "./shared/MarkdownRenderer";

export interface PlanDocumentBlockProps {
	markdown: string;
	plugin: AgentClientPlugin;
	path?: string;
	label?: string;
	summary?: string;
	requestFeedback?: boolean;
	iconName?: string;
	onQuickReply?: (text: string) => void;
	isSending?: boolean;
}

function sanitizePlanFileName(fileName?: string): string {
	const raw = (fileName ?? "")
		.replace(/\\/g, "/")
		.split("/")
		.pop()
		?.trim();
	if (!raw) return "plan.md";
	const cleaned = raw.replace(/[<>:"/\\|?*]+/g, "-").trim();
	if (!cleaned) return "plan.md";
	return /\.md$/i.test(cleaned) ? cleaned : `${cleaned}.md`;
}

/**
 * Save a plan/artifact markdown document into the vault's configured export
 * folder using a collision-safe filename (`plan.md`, `plan_2.md`, ...), then
 * open the created note.
 */
export async function savePlanDocumentToVault(
	plugin: AgentClientPlugin,
	markdown: string,
	fileName?: string,
): Promise<string> {
	const folderRaw =
		plugin.settings.exportSettings?.defaultFolder || "Agent Client";
	const folderPath = folderRaw.replace(/\/+$/, "") || "Agent Client";

	if (!plugin.app.vault.getAbstractFileByPath(folderPath)) {
		await plugin.app.vault.createFolder(folderPath);
	}

	const safeName = sanitizePlanFileName(fileName);
	const stem = safeName.replace(/\.md$/i, "") || "plan";

	let targetPath = `${folderPath}/${stem}.md`;
	if (plugin.app.vault.getAbstractFileByPath(targetPath)) {
		let found = false;
		for (let suffix = 2; suffix <= 1000; suffix++) {
			const candidate = `${folderPath}/${stem}_${suffix}.md`;
			if (!plugin.app.vault.getAbstractFileByPath(candidate)) {
				targetPath = candidate;
				found = true;
				break;
			}
		}
		if (!found) {
			targetPath = `${folderPath}/${stem}_${Date.now()}.md`;
		}
	}

	const file = await plugin.app.vault.create(targetPath, markdown);
	const leaf = plugin.app.workspace.getLeaf?.(false);
	if (leaf && typeof leaf.openFile === "function") {
		await leaf.openFile(file);
	}
	new Notice(`Saved plan to ${targetPath}`);
	return targetPath;
}

export function PlanDocumentBlock({
	markdown,
	plugin,
	path,
	label,
	summary,
	requestFeedback = false,
	iconName = "file-text",
	onQuickReply,
	isSending = false,
}: PlanDocumentBlockProps) {
	// Expanded by default so plan documents are readable without an extra click;
	// header toggles collapse so long plans can be tucked away.
	const [isExpanded, setIsExpanded] = useState(true);
	const [resolvedMarkdown, setResolvedMarkdown] = useState(markdown);
	const [copied, setCopied] = useState(false);
	const [saving, setSaving] = useState(false);
	const [approved, setApproved] = useState(false);
	const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

	useEffect(() => {
		setResolvedMarkdown(markdown);
		if (!Platform.isDesktopApp || !path || !markdown.trim()) {
			return;
		}
		let cancelled = false;
		void resolveLocalArtifactImages(markdown, path).then((next) => {
			if (!cancelled && next !== markdown) {
				setResolvedMarkdown(next);
			}
		});
		return () => {
			cancelled = true;
		};
	}, [markdown, path]);

	useEffect(() => {
		return () => {
			if (copyTimerRef.current) {
				clearTimeout(copyTimerRef.current);
			}
		};
	}, []);

	if (!markdown.trim()) return null;

	const showEmojis = plugin.settings.displaySettings.showEmojis;
	const fileName = path
		? path.replace(/\\/g, "/").split("/").pop()
		: undefined;

	const stopHeaderToggle = (
		e: React.SyntheticEvent | React.KeyboardEvent,
	) => {
		e.stopPropagation();
	};

	const handleCopy = async (e: React.MouseEvent) => {
		e.stopPropagation();
		try {
			await navigator.clipboard.writeText(markdown);
			setCopied(true);
			if (copyTimerRef.current) {
				clearTimeout(copyTimerRef.current);
			}
			copyTimerRef.current = setTimeout(() => {
				setCopied(false);
			}, 1800);
			new Notice("Plan copied to clipboard");
		} catch {
			new Notice("Failed to copy plan");
		}
	};

	const handleSave = async (e: React.MouseEvent) => {
		e.stopPropagation();
		if (saving) return;
		setSaving(true);
		try {
			await savePlanDocumentToVault(plugin, markdown, fileName);
		} catch {
			new Notice("Failed to save plan to vault");
		} finally {
			setSaving(false);
		}
	};

	const handleApprove = (e: React.MouseEvent) => {
		e.stopPropagation();
		if (!onQuickReply || isSending || approved) return;
		setApproved(true);
		onQuickReply("Approve");
	};

	return (
		<div className="agent-client-plan-document">
			<div
				className="agent-client-plan-document-header"
				onClick={() => setIsExpanded((v) => !v)}
			>
				<div
					className="agent-client-plan-document-toggle"
					role="button"
					tabIndex={0}
					aria-expanded={isExpanded}
					aria-label={`Toggle ${label ?? "Plan"}${fileName ? ` (${fileName})` : ""}`}
					onKeyDown={(e) => {
						if (e.key === "Enter" || e.key === " ") {
							e.preventDefault();
							setIsExpanded((v) => !v);
						}
					}}
				>
					{showEmojis && (
						<LucideIcon
							name={iconName}
							className="agent-client-plan-document-icon"
						/>
					)}
					<span className="agent-client-plan-document-title">
						{label ?? "Plan"}
					</span>
					{fileName && (
						<span
							className="agent-client-plan-document-path"
							title={path}
						>
							{fileName}
						</span>
					)}
					{requestFeedback && (
						<span className="agent-client-plan-document-badge">
							Feedback requested
						</span>
					)}
				</div>
				<div
					className="agent-client-plan-document-actions"
					onClick={stopHeaderToggle}
				>
					{requestFeedback && onQuickReply && (
						<button
							type="button"
							className="agent-client-plan-document-approve"
							aria-label="Approve plan"
							disabled={Boolean(isSending) || approved}
							onClick={handleApprove}
							onKeyDown={(e) => {
								if (e.key === "Enter" || e.key === " ") {
									e.stopPropagation();
								}
							}}
						>
							{approved ? "Approved" : "Approve"}
						</button>
					)}
					<button
						type="button"
						className="clickable-icon agent-client-plan-document-action-btn agent-client-plan-document-copy"
						aria-label="Copy plan markdown"
						title="Copy plan markdown"
						onClick={(e) => void handleCopy(e)}
						onKeyDown={(e) => {
							if (e.key === "Enter" || e.key === " ") {
								e.stopPropagation();
							}
						}}
					>
						<LucideIcon name={copied ? "check" : "copy"} />
					</button>
					<button
						type="button"
						className="clickable-icon agent-client-plan-document-action-btn agent-client-plan-document-save"
						aria-label="Save plan to vault"
						title="Save plan to vault"
						disabled={saving}
						onClick={(e) => void handleSave(e)}
						onKeyDown={(e) => {
							if (e.key === "Enter" || e.key === " ") {
								e.stopPropagation();
							}
						}}
					>
						<LucideIcon name="file-plus" />
					</button>
				</div>
				<LucideIcon
					name={isExpanded ? "chevron-down" : "chevron-right"}
					className="agent-client-plan-document-chevron"
				/>
			</div>
			{isExpanded && (
				<>
					{summary && (
						<div className="agent-client-plan-document-summary">
							{summary}
						</div>
					)}
					<div className="agent-client-plan-document-body">
						<MarkdownRenderer
							text={resolvedMarkdown}
							plugin={plugin}
						/>
					</div>
				</>
			)}
		</div>
	);
}
