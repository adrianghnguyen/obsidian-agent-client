import { describe, expect, it, vi } from "vitest";
import { FileSystemAdapter, TFile } from "obsidian";
import {
	openVaultFileInTab,
	resolveVaultFile,
} from "../src/utils/open-vault-file";
import type AgentClientPlugin from "../src/plugin";

function makePlugin(options: {
	basePath?: string;
	files?: Record<string, TFile>;
	leaves?: Array<{
		view?: { file?: { path: string } };
		getViewState?: () => { state?: { file?: string } };
		openFile?: ReturnType<typeof vi.fn>;
	}>;
} = {}) {
	const files = options.files ?? {
		"Notes/Alpha.md": new TFile("Notes/Alpha.md", "Alpha"),
		"Docs/Spec.md": new TFile("Docs/Spec.md", "Spec"),
	};
	const leaves = options.leaves ?? [];
	const newLeafOpenFile = vi.fn().mockResolvedValue(undefined);
	const newLeaf = { openFile: newLeafOpenFile };
	const getLeaf = vi.fn(() => newLeaf);
	const revealLeaf = vi.fn().mockResolvedValue(undefined);
	const openLinkText = vi.fn().mockResolvedValue(undefined);
	const adapter = options.basePath
		? new FileSystemAdapter(options.basePath)
		: {};

	const plugin = {
		app: {
			vault: {
				adapter,
				getAbstractFileByPath: (path: string) => files[path] ?? null,
			},
			metadataCache: {
				getFirstLinkpathDest: (link: string) => {
					return (
						Object.values(files).find(
							(file) =>
								file.path === link ||
								file.basename === link ||
								file.path.endsWith(`/${link}`),
						) ?? null
					);
				},
			},
			workspace: {
				iterateAllLeaves: (cb: (leaf: unknown) => void) => {
					for (const leaf of leaves) cb(leaf);
				},
				revealLeaf,
				getLeaf,
				openLinkText,
			},
		},
	} as unknown as AgentClientPlugin;

	return {
		plugin,
		files,
		getLeaf,
		newLeafOpenFile,
		revealLeaf,
		openLinkText,
	};
}

describe("resolveVaultFile", () => {
	it("resolves vault-relative paths", () => {
		const { plugin, files } = makePlugin();
		const res = resolveVaultFile(plugin, "Notes/Alpha.md");
		expect(res).toEqual({
			file: files["Notes/Alpha.md"],
			path: "Notes/Alpha.md",
		});
	});

	it("resolves absolute in-vault paths and file:// URIs", () => {
		const { plugin, files } = makePlugin({ basePath: "/Users/me/Vault" });
		expect(
			resolveVaultFile(plugin, "/Users/me/Vault/Notes/Alpha.md")?.file,
		).toBe(files["Notes/Alpha.md"]);
		expect(
			resolveVaultFile(
				plugin,
				"file:///Users/me/Vault/Docs/Spec.md",
			)?.file,
		).toBe(files["Docs/Spec.md"]);
	});

	it("returns null for out-of-vault absolute paths, URLs, and missing files", () => {
		const { plugin } = makePlugin({ basePath: "/Users/me/Vault" });
		expect(resolveVaultFile(plugin, "/etc/hosts")).toBeNull();
		expect(resolveVaultFile(plugin, "https://example.com/a.md")).toBeNull();
		expect(resolveVaultFile(plugin, "Notes/Missing.md")).toBeNull();
	});
});

describe("openVaultFileInTab", () => {
	it("focuses an existing tab matched by view.file.path without creating a new tab", async () => {
		const openFile = vi.fn().mockResolvedValue(undefined);
		const existingLeaf = {
			view: { file: { path: "Notes/Alpha.md" } },
			openFile,
		};
		const { plugin, getLeaf, revealLeaf } = makePlugin({
			leaves: [existingLeaf],
		});

		const ok = await openVaultFileInTab(plugin, { path: "Notes/Alpha.md" });
		expect(ok).toBe(true);
		expect(revealLeaf).toHaveBeenCalledWith(existingLeaf);
		expect(getLeaf).not.toHaveBeenCalled();
		expect(openFile).not.toHaveBeenCalled();
	});

	it("focuses a deferred tab matched by getViewState().state.file and jumps to 0-based line", async () => {
		const openFile = vi.fn().mockResolvedValue(undefined);
		const deferredLeaf = {
			view: {},
			getViewState: () => ({ state: { file: "Docs/Spec.md" } }),
			openFile,
		};
		const { plugin, files, getLeaf, revealLeaf } = makePlugin({
			leaves: [deferredLeaf],
		});

		await openVaultFileInTab(plugin, { path: "Docs/Spec.md", line: 10 });
		expect(revealLeaf).toHaveBeenCalledWith(deferredLeaf);
		expect(getLeaf).not.toHaveBeenCalled();
		expect(openFile).toHaveBeenCalledWith(files["Docs/Spec.md"], {
			eState: { line: 9 },
		});
	});

	it("opens a new tab when file is not already open and clamps line <= 1 to 0", async () => {
		const { plugin, files, getLeaf, newLeafOpenFile, revealLeaf } =
			makePlugin();

		await openVaultFileInTab(plugin, { path: "Notes/Alpha.md", line: 1 });
		expect(revealLeaf).not.toHaveBeenCalled();
		expect(getLeaf).toHaveBeenCalledWith("tab");
		expect(newLeafOpenFile).toHaveBeenCalledWith(files["Notes/Alpha.md"], {
			eState: { line: 0 },
		});

		await openVaultFileInTab(plugin, { path: "Docs/Spec.md", line: 0 });
		expect(newLeafOpenFile).toHaveBeenCalledWith(files["Docs/Spec.md"], {
			eState: { line: 0 },
		});
	});

	it("passes heading subpath via eState when opening a new tab", async () => {
		const { plugin, files, getLeaf, newLeafOpenFile } = makePlugin();

		await openVaultFileInTab(plugin, {
			path: "Docs/Spec.md",
			heading: "Architecture",
		});
		expect(getLeaf).toHaveBeenCalledWith("tab");
		expect(newLeafOpenFile).toHaveBeenCalledWith(files["Docs/Spec.md"], {
			eState: { subpath: "#Architecture" },
		});
	});
});
