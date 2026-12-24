import { Platform } from "obsidian";
import { realpath, readFile, stat } from "fs/promises";
import { dirname, isAbsolute, resolve, sep } from "path";
import type { ToolCallContent, ToolCallLocation } from "../types/chat";
import {
	extractPlanMarkdownBody,
	isCreatePlanTool,
	isCursorPlanPath,
} from "./cursor-plans";
import { normalizeRawInput, type RawInput } from "./raw-input";

export type PlanDocumentSource = "antigravity" | "cursor" | "claude" | "generic";

export interface PlanDocumentInfo {
	/** Clean display label for the card header (e.g. "Plan", "Implementation Plan", "Walkthrough"). */
	label: string;
	/** Clean filename (e.g. "plan.md", "learning_proposal.md") when a path was present. */
	fileName?: string;
	/** Raw path from diff, rawInput, locations, or title. */
	path?: string;
	/** Clean extracted markdown body (BOM, Cursor HTML comment, YAML frontmatter stripped). */
	markdown: string | null;
	/** Optional summary from rawInput.ArtifactMetadata.Summary. */
	summary?: string;
	/** True when rawInput.ArtifactMetadata.RequestFeedback === true. */
	requestFeedback: boolean;
	/** Harness/source kind for diagnostics and testing. */
	source: PlanDocumentSource;
	/** True when this is Cursor Create Plan without inline markdown (needs disk lookup). */
	needsCursorDiskLookup: boolean;
}

export interface PlanToolCallLike {
	title?: string | null;
	kind?: string | null;
	rawInput?: unknown;
	locations?: ToolCallLocation[] | null;
	content?: ToolCallContent[] | null;
}

const ANTIGRAVITY_BRAIN_PLAN_RE =
	/(?:^|\/)\.gemini\/antigravity[^/]*\/brain\/[^/]+\/(?:plan|implementation_plan|walkthrough|task)\.md$/i;

const CLAUDE_PLANS_DIR_RE = /(?:^|\/)\.claude\/plans\/[^/]+\.md$/i;

const GENERIC_PLAN_BASENAMES = new Set(["plan.md", "implementation_plan.md"]);

const NON_DOCUMENT_KINDS = new Set(["read", "search", "delete", "move"]);

function normalizePath(path: string): string {
	return path.replace(/\\/g, "/").trim();
}

function getBasename(path: string): string {
	const normalized = normalizePath(path);
	const idx = normalized.lastIndexOf("/");
	return idx >= 0 ? normalized.slice(idx + 1) : normalized;
}

function isMarkdownPath(path: string): boolean {
	return normalizePath(path).toLowerCase().endsWith(".md");
}

function getStringField(
	record: RawInput | undefined,
	keys: readonly string[],
): string | undefined {
	if (!record) return undefined;
	for (const key of keys) {
		const value = record[key];
		if (typeof value === "string" && value.length > 0) {
			return value;
		}
	}
	return undefined;
}

function getArtifactMetadata(raw: RawInput | undefined): RawInput | undefined {
	if (!raw) return undefined;
	return normalizeRawInput(raw.ArtifactMetadata);
}

/**
 * True when `path` points to a known plan or harness-managed plan/artifact file.
 * Does NOT match ordinary vault notes such as `Notes/plan for failure.md`.
 */
export function isPlanDocumentPath(path: string | null | undefined): boolean {
	if (!path) return false;
	const normalized = normalizePath(path);
	if (!normalized) return false;
	const lower = normalized.toLowerCase();

	if (isCursorPlanPath(normalized)) return true;
	if (CLAUDE_PLANS_DIR_RE.test(lower)) return true;
	if (ANTIGRAVITY_BRAIN_PLAN_RE.test(lower)) return true;

	const basename = getBasename(lower);
	return GENERIC_PLAN_BASENAMES.has(basename);
}

/**
 * True when a tool call is Claude Code's ExitPlanMode tool.
 */
export function isExitPlanModeTool(
	title?: string | null,
	rawInput?: unknown,
): boolean {
	const raw = normalizeRawInput(rawInput);
	const toolName = raw?._toolName;
	if (typeof toolName === "string") {
		const normalizedName = toolName.trim().toLowerCase().replace(/[_-]/g, "");
		if (normalizedName === "exitplanmode") {
			return true;
		}
	}
	if (!title) return false;
	return /^exit[\s_-]*plan[\s_-]*mode$/i.test(title.trim());
}

/**
 * True when `rawInput.ArtifactMetadata.UserFacing === true` for a markdown artifact.
 */
export function hasUserFacingArtifactMetadata(
	rawInput?: unknown,
	fallbackPath?: string | null,
): boolean {
	const raw = normalizeRawInput(rawInput);
	const meta = getArtifactMetadata(raw);
	if (meta?.UserFacing !== true) return false;

	const path =
		getStringField(raw, ["Path", "path", "TargetFile"]) ??
		fallbackPath ??
		undefined;
	if (path) {
		return isMarkdownPath(path);
	}

	const content = getStringField(raw, ["Content", "content"]);
	return content !== undefined;
}

function extractPathFromTitle(title?: string | null): string | undefined {
	if (!title) return undefined;
	const trimmed = title.trim();
	const match = /^file\s+(.+)$/i.exec(trimmed);
	if (!match) return undefined;
	return match[1].trim();
}

function collectCandidatePaths(
	call: PlanToolCallLike,
	raw: RawInput | undefined,
): string[] {
	const paths: string[] = [];
	const seen = new Set<string>();

	const push = (value: string | null | undefined) => {
		if (!value) return;
		const trimmed = value.trim();
		if (!trimmed || seen.has(trimmed)) return;
		seen.add(trimmed);
		paths.push(trimmed);
	};

	if (call.content) {
		for (const item of call.content) {
			if (item.type === "diff") {
				push(item.path);
			}
		}
	}

	push(getStringField(raw, ["Path", "path", "TargetFile", "file_path"]));

	if (call.locations) {
		for (const loc of call.locations) {
			push(loc.path);
		}
	}

	push(extractPathFromTitle(call.title));
	return paths;
}

function detectSource(
	path: string | undefined,
	createPlan: boolean,
	exitPlanMode: boolean,
	userFacingMeta: boolean,
): PlanDocumentSource {
	if (userFacingMeta) return "antigravity";
	if (path) {
		const lower = normalizePath(path).toLowerCase();
		if (ANTIGRAVITY_BRAIN_PLAN_RE.test(lower)) return "antigravity";
		if (isCursorPlanPath(lower)) return "cursor";
		if (CLAUDE_PLANS_DIR_RE.test(lower)) return "claude";
	}
	if (createPlan) return "cursor";
	if (exitPlanMode) return "claude";
	return "generic";
}

function formatPlanLabel(fileName: string | undefined): string {
	if (!fileName) return "Plan";
	const lower = fileName.toLowerCase();
	if (lower === "plan.md" || lower.endsWith(".plan.md")) {
		return "Plan";
	}
	if (lower === "implementation_plan.md") {
		return "Implementation Plan";
	}
	if (lower === "walkthrough.md") {
		return "Walkthrough";
	}
	if (lower === "task.md") {
		return "Task";
	}
	const stem = fileName.replace(/\.md$/i, "");
	const words = stem
		.split(/[_-]+/)
		.map((w) => w.trim())
		.filter((w) => w.length > 0);
	if (words.length === 0) return "Plan";
	return words
		.map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
		.join(" ");
}

/**
 * True when a tool call represents a harness plan or user-facing markdown artifact.
 */
export function isPlanDocumentToolCall(call: PlanToolCallLike): boolean {
	const raw = normalizeRawInput(call.rawInput);
	const createPlan = isCreatePlanTool(call.title, raw);
	const exitPlanMode = isExitPlanModeTool(call.title, raw);

	if (createPlan || exitPlanMode) {
		return true;
	}

	const candidatePaths = collectCandidatePaths(call, raw);
	const userFacingMeta = hasUserFacingArtifactMetadata(
		raw,
		candidatePaths[0],
	);
	if (userFacingMeta) {
		return true;
	}

	if (call.kind && NON_DOCUMENT_KINDS.has(call.kind)) {
		return false;
	}

	return candidatePaths.some((p) => isPlanDocumentPath(p));
}

/**
 * Extract structured plan/artifact metadata and cleaned markdown body from a tool call.
 * Returns `null` if the tool call is not a recognized plan or user-facing markdown artifact.
 */
export function extractPlanDocumentInfo(
	call: PlanToolCallLike,
): PlanDocumentInfo | null {
	if (!isPlanDocumentToolCall(call)) {
		return null;
	}

	const raw = normalizeRawInput(call.rawInput);
	const createPlan = isCreatePlanTool(call.title, raw);
	const exitPlanMode = isExitPlanModeTool(call.title, raw);
	const candidatePaths = collectCandidatePaths(call, raw);
	const userFacingMeta = hasUserFacingArtifactMetadata(
		raw,
		candidatePaths[0],
	);
	const meta = getArtifactMetadata(raw);

	const matchedPath =
		candidatePaths.find((p) => isPlanDocumentPath(p)) ??
		(userFacingMeta
			? candidatePaths.find((p) => isMarkdownPath(p)) ?? candidatePaths[0]
			: candidatePaths[0]);

	const fileName = matchedPath ? getBasename(matchedPath) : undefined;
	const source = detectSource(
		matchedPath,
		createPlan,
		exitPlanMode,
		userFacingMeta,
	);

	// Extract raw markdown body
	let rawMarkdown: string | undefined;

	if (call.content) {
		for (const item of call.content) {
			if (item.type !== "diff") continue;
			if (
				isPlanDocumentPath(item.path) ||
				(userFacingMeta && isMarkdownPath(item.path))
			) {
				if (item.newText) {
					rawMarkdown = item.newText;
					break;
				}
			}
		}
	}

	if (!rawMarkdown) {
		rawMarkdown = getStringField(raw, ["Content", "content", "plan", "Plan"]);
	}

	if (!rawMarkdown && call.content) {
		for (const item of call.content) {
			if (item.type === "content" && item.text.trim().length > 0) {
				rawMarkdown = item.text;
				break;
			}
		}
	}

	const cleaned = rawMarkdown
		? extractPlanMarkdownBody(rawMarkdown)
		: null;
	const markdown = cleaned && cleaned.trim().length > 0 ? cleaned : null;

	const summaryRaw = meta?.Summary;
	const summary =
		typeof summaryRaw === "string" && summaryRaw.trim().length > 0
			? summaryRaw.trim()
			: undefined;

	return {
		label: formatPlanLabel(fileName),
		fileName,
		path: matchedPath,
		markdown,
		summary,
		requestFeedback: meta?.RequestFeedback === true,
		source,
		needsCursorDiskLookup: createPlan && markdown === null,
	};
}

const MAX_ARTIFACT_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_ARTIFACT_IMAGES_PER_DOC = 10;

const IMAGE_MIME_BY_EXT: Record<string, string> = {
	".png": "image/png",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".webp": "image/webp",
	".gif": "image/gif",
};

function toLocalFilePath(rawPath: string): string {
	let p = rawPath.trim();
	if (p.startsWith("file://")) {
		try {
			const url = new URL(p);
			p = decodeURIComponent(url.pathname);
		} catch {
			return "";
		}
	}
	// Strip Windows leading slash `/C:/...`
	if (/^\/[a-zA-Z]:[\\/]/.test(p)) {
		p = p.slice(1);
	}
	return p;
}

function getImageMimeType(filePath: string): string | null {
	const lower = filePath.toLowerCase();
	for (const [ext, mime] of Object.entries(IMAGE_MIME_BY_EXT)) {
		if (lower.endsWith(ext)) return mime;
	}
	return null;
}

function isWithinDirectory(
	candidateCanonical: string,
	dirCanonical: string,
): boolean {
	if (process.platform === "win32") {
		const cand = candidateCanonical.toLowerCase();
		const dir = dirCanonical.toLowerCase();
		return cand === dir || cand.startsWith(dir + sep);
	}
	return (
		candidateCanonical === dirCanonical ||
		candidateCanonical.startsWith(dirCanonical + sep)
	);
}

/**
 * Resolve local Markdown image links (`![alt](path)`) inside a plan/artifact
 * document to CSP-safe `data:<mime>;base64,...` URIs on desktop.
 *
 * Strictly scoped to the artifact file's own directory tree (realpath check
 * rejects `..` traversal or symlinks escaping the artifact directory).
 * Leaves `http(s)://`, `data:`, missing, oversized (>5 MB), or out-of-scope
 * paths untouched.
 */
export async function resolveLocalArtifactImages(
	markdown: string,
	artifactPath?: string | null,
): Promise<string> {
	if (!Platform.isDesktopApp || !artifactPath || !markdown) {
		return markdown;
	}

	const localArtifactPath = toLocalFilePath(artifactPath);
	if (!localArtifactPath) return markdown;

	const artifactDir = dirname(localArtifactPath);
	let canonicalArtifactDir: string;
	try {
		canonicalArtifactDir = await realpath(artifactDir);
	} catch {
		return markdown;
	}

	const imageRe =
		/!\[([^\]]*)\]\((<[^>]+>|[^)\s]+)(\s+"[^"]*")?\)/g;
	const matches: Array<{
		fullMatch: string;
		index: number;
		alt: string;
		rawTarget: string;
		titleSuffix: string;
	}> = [];

	let match: RegExpExecArray | null;
	while ((match = imageRe.exec(markdown)) !== null) {
		const rawTarget = match[2].startsWith("<") && match[2].endsWith(">")
			? match[2].slice(1, -1)
			: match[2];
		matches.push({
			fullMatch: match[0],
			index: match.index,
			alt: match[1],
			rawTarget,
			titleSuffix: match[3] ?? "",
		});
	}

	if (matches.length === 0) return markdown;

	let out = "";
	let cursor = 0;
	let resolvedCount = 0;

	for (const m of matches) {
		out += markdown.slice(cursor, m.index);
		cursor = m.index + m.fullMatch.length;

		if (resolvedCount >= MAX_ARTIFACT_IMAGES_PER_DOC) {
			out += m.fullMatch;
			continue;
		}

		const targetLower = m.rawTarget.trim().toLowerCase();
		if (
			!targetLower ||
			targetLower.startsWith("http://") ||
			targetLower.startsWith("https://") ||
			targetLower.startsWith("data:") ||
			targetLower.startsWith("blob:") ||
			targetLower.startsWith("#")
		) {
			out += m.fullMatch;
			continue;
		}

		const localTarget = toLocalFilePath(m.rawTarget);
		if (!localTarget) {
			out += m.fullMatch;
			continue;
		}

		const mime = getImageMimeType(localTarget);
		if (!mime) {
			out += m.fullMatch;
			continue;
		}

		const candidate = isAbsolute(localTarget)
			? localTarget
			: resolve(artifactDir, localTarget);

		try {
			const canonicalTarget = await realpath(candidate);
			if (!isWithinDirectory(canonicalTarget, canonicalArtifactDir)) {
				out += m.fullMatch;
				continue;
			}

			const st = await stat(canonicalTarget);
			if (!st.isFile() || st.size > MAX_ARTIFACT_IMAGE_BYTES) {
				out += m.fullMatch;
				continue;
			}

			const buf = await readFile(canonicalTarget);
			resolvedCount++;
			out += `![${m.alt}](data:${mime};base64,${buf.toString("base64")}${m.titleSuffix})`;
		} catch {
			out += m.fullMatch;
		}
	}

	out += markdown.slice(cursor);
	return out;
}
