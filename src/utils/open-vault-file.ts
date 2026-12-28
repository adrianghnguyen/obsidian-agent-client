/**
 * Helpers for resolving vault files from tool/message paths and opening them
 * in Obsidian tabs — focusing an existing tab when already open, or opening a
 * new tab otherwise.
 */

import {
	FileSystemAdapter,
	TFile,
	parseLinktext,
	type OpenViewState,
	type WorkspaceLeaf,
} from "obsidian";
import type AgentClientPlugin from "../plugin";
import { isAbsolutePath } from "./paths";

export interface ResolvedVaultFile {
	file: TFile;
	path: string;
}

export interface OpenVaultFileTarget {
	path: string;
	heading?: string;
	/** 1-based line number from tool call locations. */
	line?: number;
}

function normalizeSlashes(path: string): string {
	return path.replace(/\\/g, "/");
}

function stripFileUri(path: string): string {
	const trimmed = path.trim();
	if (trimmed.toLowerCase().startsWith("file://")) {
		try {
			return decodeURIComponent(trimmed.slice("file://".length));
		} catch {
			return trimmed.slice("file://".length);
		}
	}
	return trimmed;
}

function relativizeVaultPath(
	raw: string,
	vaultBasePath: string | null,
): string | null {
	let path = stripFileUri(raw);
	if (!path) return null;

	// Reject non-file URL schemes (e.g. https:, mailto:), keeping Windows drive letters.
	if (/^[a-z][a-z0-9+.-]*:/i.test(path) && !/^[A-Za-z]:[\\/]/.test(path)) {
		return null;
	}

	path = normalizeSlashes(path).replace(/^\.\//, "");

	if (vaultBasePath) {
		const base = normalizeSlashes(vaultBasePath).replace(/\/+$/, "");
		const lowerPath = path.toLowerCase();
		const lowerBase = base.toLowerCase();
		if (lowerPath === lowerBase) return null;
		if (lowerPath.startsWith(lowerBase + "/")) {
			path = path.slice(base.length + 1);
		}
	}

	if (isAbsolutePath(path)) return null;
	if (!path || path === "." || path.endsWith("/")) return null;
	return path;
}

/**
 * Resolve a raw vault-relative path, absolute in-vault path, `file://` URI,
 * or wikilink target to a vault `TFile`. Returns `null` for out-of-vault or
 * missing files.
 */
export function resolveVaultFile(
	plugin: AgentClientPlugin,
	rawPathOrLink: string,
): ResolvedVaultFile | null {
	const adapter = plugin.app.vault.adapter;
	const vaultBasePath =
		adapter instanceof FileSystemAdapter ? adapter.getBasePath() : null;
	const relPath = relativizeVaultPath(rawPathOrLink, vaultBasePath);
	if (!relPath) return null;

	const { path: linkPath } = parseLinktext(relPath);
	if (!linkPath) return null;

	const byPath = plugin.app.vault.getAbstractFileByPath(linkPath);
	if (byPath instanceof TFile) {
		return { file: byPath, path: byPath.path };
	}

	const dest = plugin.app.metadataCache?.getFirstLinkpathDest?.(linkPath, "");
	if (dest instanceof TFile) {
		return { file: dest, path: dest.path };
	}

	return null;
}

function findExistingLeafForPath(
	workspace: AgentClientPlugin["app"]["workspace"],
	path: string,
): WorkspaceLeaf | null {
	const leaves: WorkspaceLeaf[] = [];
	if (typeof workspace.iterateAllLeaves === "function") {
		workspace.iterateAllLeaves((leaf) => {
			leaves.push(leaf);
		});
	} else if (typeof workspace.getLeavesOfType === "function") {
		leaves.push(...workspace.getLeavesOfType("markdown"));
	}

	for (const leaf of leaves) {
		const viewFilePath = (
			leaf.view as { file?: { path?: string } } | undefined
		)?.file?.path;
		if (viewFilePath === path) {
			return leaf;
		}
		const stateFile = (
			leaf.getViewState?.()?.state as { file?: unknown } | undefined
		)?.file;
		if (stateFile === path) {
			return leaf;
		}
	}

	return null;
}

function buildOpenState(
	target: OpenVaultFileTarget,
): OpenViewState | undefined {
	if (target.line != null) {
		return { eState: { line: Math.max(0, target.line - 1) } };
	}
	if (target.heading) {
		return { eState: { subpath: `#${target.heading}` } };
	}
	return undefined;
}

/**
 * Open a vault file by focusing an existing tab if it is already open, or
 * opening it in a new tab otherwise. Optionally jumps to a 1-based line or
 * heading subpath.
 */
export async function openVaultFileInTab(
	plugin: AgentClientPlugin,
	target: OpenVaultFileTarget,
): Promise<boolean> {
	const { workspace, vault } = plugin.app;
	if (!target.path) return false;

	const openState = buildOpenState(target);
	const abstractFile = vault.getAbstractFileByPath?.(target.path);
	const file = abstractFile instanceof TFile ? abstractFile : null;

	const existingLeaf = findExistingLeafForPath(workspace, target.path);
	if (existingLeaf) {
		if (typeof workspace.revealLeaf === "function") {
			await workspace.revealLeaf(existingLeaf);
		} else {
			workspace.setActiveLeaf(existingLeaf, { focus: true });
		}

		if (openState) {
			if (file && typeof existingLeaf.openFile === "function") {
				await existingLeaf.openFile(file, openState);
			} else if (target.heading) {
				await workspace.openLinkText?.(
					`${target.path}#${target.heading}`,
					"",
					false,
				);
			}
		}
		return true;
	}

	if (file && typeof workspace.getLeaf === "function") {
		const leaf = workspace.getLeaf("tab");
		await leaf.openFile(file, openState);
		return true;
	}

	const linkTarget = target.heading
		? `${target.path}#${target.heading}`
		: target.path;
	await workspace.openLinkText?.(linkTarget, "", "tab");
	return true;
}
