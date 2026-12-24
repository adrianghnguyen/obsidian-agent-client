import * as React from "react";
const { useState, useRef, useEffect, useLayoutEffect, useCallback, useMemo } =
	React;
import { useSyncExternalStore } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Menu, Notice, setIcon } from "obsidian";

import type AgentClientPlugin from "../plugin";
import type {
	IChatViewContainer,
	ChatViewType,
	SessionStatus,
} from "../services/view-registry";
import type { ChatInputState } from "../types/chat";

// Context imports
import { ChatContextProvider } from "./ChatContext";

// Component imports
import { ChatPanel, type ChatPanelCallbacks } from "./ChatPanel";
import { ChatPanelDelegate } from "./chat-panel-delegate";
import { HeaderButton } from "./shared/IconButton";
import { FloatingTransparencyLockButton } from "./shared/FloatingTransparencyLockButton";
import { WindowMinimizeCloseButton } from "./shared/WindowMinimizeCloseButton";
import {
	SessionStatusIcon,
	sessionStatusLabel,
} from "./shared/SessionStatusIcon";

// Service imports
import { VaultService } from "../services/vault-service";

// Hooks imports
import {
	FLOATING_WINDOW_SIZE_MIN,
	FLOATING_WINDOW_TOP_INSET_MAX,
	resolveFloatingWindowLayout,
} from "../services/settings-normalizer";
import { floatingWindowLocalLayoutsEqual } from "../services/floating-window-local-storage";
import { useFloatingIdleOpacity } from "../hooks/useFloatingIdleOpacity";
import { useLongPress } from "../hooks/useLongPress";
import { useSettings } from "../hooks/useSettings";
import { isSessionPinned } from "../services/session-history-pin";
import { addPinSessionMenuItem } from "./pin-session-menu";
import {
	focusChatComposerTextarea,
	queryChatComposerTextarea,
	scheduleChatComposerFocus,
} from "../utils/chat-composer-focus";
import {
	beginPlacementDrag,
	placementKeepsClient,
} from "../services/chat-placement";
import {
	FloatingPresenceProvider,
	useCreateFloatingPresenceLatch,
} from "./FloatingPresenceContext";

// ============================================================
// Helpers
// ============================================================

const FLOATING_TOP_INSET_GAP = 4;

/**
 * Measure the bottom edge of Obsidian's top chrome (titlebar + tab header)
 * so the floating window's drag handle never slides behind it.
 * Uses querySelectorAll so a collapsed sidebar tab header cannot mask
 * the visible main workspace tab bar.
 */
function getFloatingWindowTopInset(): number {
	let topChrome = 0;
	const selectors = [".titlebar", ".workspace-tab-header-container"];
	for (const selector of selectors) {
		for (const el of Array.from(document.querySelectorAll(selector))) {
			const rect = el.getBoundingClientRect();
			if (
				rect.width > 0 &&
				rect.height > 0 &&
				rect.top >= 0 &&
				rect.top <= 40
			) {
				topChrome = Math.max(topChrome, rect.bottom);
			}
		}
	}
	if (topChrome <= 0) return 0;
	return Math.min(
		FLOATING_WINDOW_TOP_INSET_MAX,
		Math.ceil(topChrome) + FLOATING_TOP_INSET_GAP,
	);
}

function clampSize(
	width: number,
	height: number,
	minTop = getFloatingWindowTopInset(),
): { width: number; height: number } {
	const safeMinTop = Math.max(
		0,
		Math.min(
			minTop,
			FLOATING_WINDOW_TOP_INSET_MAX,
			Math.max(0, window.innerHeight - FLOATING_WINDOW_SIZE_MIN.height),
		),
	);
	const maxHeight = Math.max(
		FLOATING_WINDOW_SIZE_MIN.height,
		window.innerHeight - safeMinTop,
	);
	return {
		width: Math.min(width, window.innerWidth),
		height: Math.min(height, maxHeight),
	};
}

function clampPosition(
	x: number,
	y: number,
	width: number,
	height: number,
	minTop = getFloatingWindowTopInset(),
): { x: number; y: number } {
	const safeMinTop = Math.max(
		0,
		Math.min(
			minTop,
			FLOATING_WINDOW_TOP_INSET_MAX,
			Math.max(0, window.innerHeight - FLOATING_WINDOW_SIZE_MIN.height),
		),
	);
	return {
		x: Math.max(0, Math.min(x, window.innerWidth - width)),
		y: Math.max(safeMinTop, Math.min(y, window.innerHeight - height)),
	};
}

function fitToViewport(
	x: number,
	y: number,
	width: number,
	height: number,
): {
	position: { x: number; y: number };
	size: { width: number; height: number };
} {
	const minTop = getFloatingWindowTopInset();
	const size = clampSize(width, height, minTop);
	const position = clampPosition(x, y, size.width, size.height, minTop);
	return { position, size };
}

function getInitialFloatingLayout(
	plugin: AgentClientPlugin,
	initialPosition?: { x: number; y: number } | null,
) {
	return resolveFloatingWindowLayout(
		plugin.settings,
		{
			width: window.innerWidth,
			height: window.innerHeight,
			minTop: getFloatingWindowTopInset(),
		},
		initialPosition,
		plugin.getFloatingWindowLocalLayout(),
	);
}

/**
 * Debounced persistence of floating window layout to floatingWindowLast*.
 * Flushes pending saves on unmount and via persistLayoutNow().
 */
function usePersistFloatingLayout(
	plugin: AgentClientPlugin,
	size: { width: number; height: number },
	position: { x: number; y: number },
	onRegisterPersist?: (persist: (() => void) | null) => void,
): void {
	const sizeRef = useRef(size);
	const positionRef = useRef(position);
	const timerRef = useRef<number | null>(null);
	const pendingRef = useRef(false);

	useEffect(() => {
		sizeRef.current = size;
	}, [size]);
	useEffect(() => {
		positionRef.current = position;
	}, [position]);

	const saveNow = useCallback(() => {
		const s = sizeRef.current;
		const p = positionRef.current;
		const layout = { lastSize: s, lastPosition: p };
		if (
			floatingWindowLocalLayoutsEqual(
				plugin.getFloatingWindowLocalLayout(),
				layout,
			)
		) {
			return;
		}
		plugin.saveFloatingWindowLocalLayout(layout);
	}, [plugin]);

	const flushNow = useCallback(() => {
		if (timerRef.current !== null) {
			window.clearTimeout(timerRef.current);
			timerRef.current = null;
		}
		if (pendingRef.current) {
			pendingRef.current = false;
			saveNow();
		} else {
			// Still compare — covers quit flush when timer already fired
			saveNow();
		}
	}, [saveNow]);

	useEffect(() => {
		pendingRef.current = true;
		if (timerRef.current !== null) {
			window.clearTimeout(timerRef.current);
		}
		timerRef.current = window.setTimeout(() => {
			timerRef.current = null;
			if (pendingRef.current) {
				pendingRef.current = false;
				saveNow();
			}
		}, 500);
		return () => {
			if (timerRef.current !== null) {
				window.clearTimeout(timerRef.current);
				timerRef.current = null;
			}
		};
	}, [size, position, saveNow]);

	useEffect(() => {
		onRegisterPersist?.(flushNow);
		return () => {
			flushNow();
			onRegisterPersist?.(null);
		};
	}, [flushNow, onRegisterPersist]);
}

// ============================================================
// FloatingViewContainer Class (standalone multi-window mode)
// ============================================================

/**
 * Wrapper class that implements IChatViewContainer for floating chat views.
 * Manages the React component lifecycle and provides the interface for
 * unified view management via ChatViewRegistry.
 */
export class FloatingViewContainer implements IChatViewContainer {
	readonly viewType: ChatViewType = "floating";
	readonly viewId: string;

	private plugin: AgentClientPlugin;
	private root: Root | null = null;
	private containerEl: HTMLElement;
	private panelDelegate = new ChatPanelDelegate();
	private setExpanded: ((expanded: boolean) => void) | null = null;
	private isExpandedState = false;
	private containerRefEl: HTMLElement | null = null;
	private persistLayout: (() => void) | null = null;

	constructor(
		plugin: AgentClientPlugin,
		instanceId: string,
		explicitViewId?: string,
	) {
		this.plugin = plugin;
		// viewId format: "floating-chat-{instanceId}" unless this window is
		// adopting a docked chat's existing id (and its ACP client).
		this.viewId = explicitViewId ?? `floating-chat-${instanceId}`;
		// Main-window document, not activeDocument: creation may run while the
		// Settings window (its own window since Obsidian 1.13) holds focus.
		this.containerEl = plugin.app.workspace.containerEl.doc.body.createDiv({
			cls: "agent-client-floating-view-root",
		});
	}

	/**
	 * Mount the React component and register with the plugin.
	 */
	mount(
		initialExpanded: boolean,
		initialPosition?: { x: number; y: number },
		initialAgentId?: string,
		restoreSessionId?: string,
		freshPlacementKey?: string,
		initialCwd?: string,
	): void {
		this.root = createRoot(this.containerEl);
		this.root.render(
			<FloatingChatComponent
				plugin={this.plugin}
				viewId={this.viewId}
				initialExpanded={initialExpanded}
				initialPosition={initialPosition}
				initialAgentId={initialAgentId}
				initialCwd={initialCwd}
				initialRestoreSessionId={restoreSessionId}
				freshPlacementKey={freshPlacementKey}
				onRegisterCallbacks={(cbs) => {
					this.panelDelegate.setCallbacks(cbs);
				}}
				onRegisterExpanded={(fn) => {
					this.setExpanded = fn;
				}}
				onExpandedChange={(expanded) => {
					this.isExpandedState = expanded;
				}}
				onContainerRef={(el) => {
					this.containerRefEl = el;
				}}
				onRegisterPersist={(fn) => {
					this.persistLayout = fn;
				}}
			/>,
		);

		this.isExpandedState = initialExpanded;
		if (initialExpanded) {
			this.scheduleFocusInput();
		}

		// Register with plugin's view registry
		this.plugin.viewRegistry.register(this);
	}

	private scheduleFocusInput(): void {
		scheduleChatComposerFocus(() =>
			queryChatComposerTextarea(this.containerRefEl),
		);
	}

	/** Flush last size/position to settings (quit / unload). */
	persistLayoutNow(): void {
		this.persistLayout?.();
	}

	/**
	 * Unmount the React component and unregister from the plugin.
	 */
	unmount(): void {
		this.persistLayoutNow();
		this.plugin.viewRegistry.unregisterInstance(this);

		if (this.root) {
			this.root.unmount();
			this.root = null;
		}
		this.containerEl.remove();
	}

	// ============================================================
	// IChatViewContainer Implementation
	// ============================================================

	getDisplayName(): string {
		return this.panelDelegate.getDisplayName();
	}

	getSessionStatus(): SessionStatus {
		return this.panelDelegate.getSessionStatus();
	}

	isAwaitingReply(): boolean {
		return this.panelDelegate.isAwaitingReply();
	}

	getSessionTitle(): string {
		return this.panelDelegate.getSessionTitle();
	}

	getSessionId(): string | null {
		return this.panelDelegate.getSessionId();
	}

	closeContainer(): void {
		this.unmount();
	}

	preparePlacementMove() {
		const snapshot = this.panelDelegate.capturePlacement();
		if (!snapshot || !placementKeepsClient(snapshot)) return snapshot;
		this.panelDelegate.armPreserveOnUnmount();
		return snapshot;
	}

	onActivate(): void {
		this.containerEl.classList.add("is-focused");
	}

	onDeactivate(): void {
		this.containerEl.classList.remove("is-focused");
	}

	focus(): void {
		// Expand if collapsed, then focus the composer ("bring this chat to type").
		if (!this.isExpandedState) {
			this.isExpandedState = true;
			this.setExpanded?.(true);
		}
		this.scheduleFocusInput();
	}

	hasFocus(): boolean {
		return (
			this.isExpandedState &&
			(this.containerRefEl?.contains(activeDocument.activeElement) ??
				false)
		);
	}

	isExpanded(): boolean {
		return this.isExpandedState;
	}

	expand(): void {
		if (!this.isExpandedState) {
			this.isExpandedState = true;
			this.setExpanded?.(true);
			this.scheduleFocusInput();
		}
	}

	collapse(): void {
		if (this.isExpandedState) {
			this.isExpandedState = false;
			this.setExpanded?.(false);
		}
	}

	getInputState(): ChatInputState | null {
		return this.panelDelegate.getInputState();
	}

	setInputState(state: ChatInputState): void {
		this.panelDelegate.setInputState(state);
	}

	canSend(): boolean {
		return this.panelDelegate.canSend();
	}

	async sendMessage(): Promise<boolean> {
		return this.panelDelegate.sendMessage();
	}

	async cancelOperation(): Promise<void> {
		await this.panelDelegate.cancelOperation();
	}

	openSessionHistory(): void {
		this.panelDelegate.openSessionHistory();
	}

	getContainerEl(): HTMLElement {
		return this.containerEl;
	}
}

// ============================================================
// FloatingTabContainer + FloatingTabbedShell (tabs mode)
// ============================================================

interface TabPanelSpec {
	viewId: string;
	initialAgentId?: string;
	restoreSessionId?: string;
	freshPlacementKey?: string;
	initialCwd?: string;
}

interface FloatingTabbedShellApi {
	addTab: (
		viewId: string,
		initialAgentId?: string,
		restoreSessionId?: string,
		freshPlacementKey?: string,
		initialCwd?: string,
	) => void;
	removeTab: (viewId: string) => void;
	activateTab: (viewId: string) => void;
	setExpanded: (expanded: boolean) => void;
	bumpTitles: () => void;
	/** Focus the textarea for a specific tab (defaults to the active tab). */
	focusActiveInput: (viewId?: string) => void;
	getWindowEl: () => HTMLElement | null;
	isExpanded: () => boolean;
}

/**
 * Registry-facing container for one chat tab inside a shared floating shell.
 * Same viewId / viewType contract as FloatingViewContainer so focus cycling
 * and the floating-button instance menu keep working unchanged.
 */
export class FloatingTabContainer implements IChatViewContainer {
	readonly viewType: ChatViewType = "floating";
	readonly viewId: string;

	private shell: FloatingTabbedShell;
	private panelDelegate = new ChatPanelDelegate();

	constructor(
		shell: FloatingTabbedShell,
		instanceId: string,
		explicitViewId?: string,
	) {
		this.shell = shell;
		this.viewId = explicitViewId ?? `floating-chat-${instanceId}`;
	}

	setCallbacks(callbacks: ChatPanelCallbacks | null): void {
		this.panelDelegate.setCallbacks(callbacks);
	}

	getDisplayName(): string {
		return this.panelDelegate.getDisplayName();
	}

	getSessionStatus(): SessionStatus {
		return this.panelDelegate.getSessionStatus();
	}

	isAwaitingReply(): boolean {
		return this.panelDelegate.isAwaitingReply();
	}

	getSessionTitle(): string {
		return this.panelDelegate.getSessionTitle();
	}

	getSessionId(): string | null {
		return this.panelDelegate.getSessionId();
	}

	/** Agent/cwd for pin menu when the session is not yet in savedSessions. */
	getPinSessionCreateIfMissing():
		| { agentId: string; cwd: string; title?: string }
		| undefined {
		const snap = this.panelDelegate.capturePlacement();
		if (!snap) return undefined;
		return {
			agentId: snap.agentId,
			cwd: snap.cwd,
			title: this.getSessionTitle(),
		};
	}

	closeContainer(): void {
		this.shell.removeTab(this.viewId);
	}

	preparePlacementMove() {
		const snapshot = this.panelDelegate.capturePlacement();
		if (!snapshot || !placementKeepsClient(snapshot)) return snapshot;
		this.panelDelegate.armPreserveOnUnmount();
		return snapshot;
	}

	onActivate(): void {
		this.shell.activateTab(this.viewId);
		this.shell.markFocused(true);
	}

	onDeactivate(): void {
		this.shell.markFocused(false);
	}

	focus(): void {
		this.shell.activateTab(this.viewId);
		this.shell.expand();
		// Registry focus must not depend on textarea focus succeeding — inactive
		// panels are `hidden`, so focusing their input before React paints fails
		// and can leave the previous tab marked focused.
		this.shell.setRegistryFocused(this.viewId);
		this.shell.focusActiveInput(this.viewId);
	}

	hasFocus(): boolean {
		return this.shell.hasFocus(this.viewId);
	}

	isExpanded(): boolean {
		return this.shell.isExpanded();
	}

	expand(): void {
		this.shell.activateTab(this.viewId);
		this.shell.expand();
	}

	collapse(): void {
		this.shell.collapse();
	}

	getInputState(): ChatInputState | null {
		return this.panelDelegate.getInputState();
	}

	setInputState(state: ChatInputState): void {
		this.panelDelegate.setInputState(state);
	}

	canSend(): boolean {
		return this.panelDelegate.canSend();
	}

	async sendMessage(): Promise<boolean> {
		return this.panelDelegate.sendMessage();
	}

	async cancelOperation(): Promise<void> {
		await this.panelDelegate.cancelOperation();
	}

	openSessionHistory(): void {
		this.panelDelegate.openSessionHistory();
	}

	getContainerEl(): HTMLElement {
		return this.shell.getContainerEl();
	}
}

/**
 * Owns one floating window DOM root and hosts multiple independent chat tabs.
 */
export class FloatingTabbedShell {
	private plugin: AgentClientPlugin;
	private root: Root | null = null;
	private containerEl: HTMLElement;
	private tabs = new Map<string, FloatingTabContainer>();
	private api: FloatingTabbedShellApi | null = null;
	private pendingTabs: TabPanelSpec[] = [];
	private isExpandedState = false;
	private activeTabId: string | null = null;
	private initialExpanded: boolean;
	private initialPosition?: { x: number; y: number };
	private persistLayout: (() => void) | null = null;

	constructor(
		plugin: AgentClientPlugin,
		initialExpanded: boolean,
		initialPosition?: { x: number; y: number },
	) {
		this.plugin = plugin;
		this.initialExpanded = initialExpanded;
		this.initialPosition = initialPosition;
		this.isExpandedState = initialExpanded;
		this.containerEl = plugin.app.workspace.containerEl.doc.body.createDiv({
			cls: "agent-client-floating-view-root",
		});
	}

	mount(): void {
		this.root = createRoot(this.containerEl);
		this.root.render(
			<FloatingTabbedShellComponent
				plugin={this.plugin}
				initialExpanded={this.initialExpanded}
				initialPosition={this.initialPosition}
				getTabContainer={(viewId) => this.tabs.get(viewId) ?? null}
				onCloseTab={(viewId) => this.removeTab(viewId)}
				onCloseWindow={() => this.closeWindow()}
				onOpenNewTab={() => {
					this.plugin.openNewFloatingChat(true);
				}}
				onDockAllTabs={() => {
					void this.dockAllTabs();
				}}
				onExpandedChange={(expanded) => {
					this.isExpandedState = expanded;
				}}
				onActiveTabChange={(viewId) => {
					this.activeTabId = viewId;
				}}
				onRegisterPersist={(fn) => {
					this.persistLayout = fn;
				}}
				onRegisterApi={(api) => {
					this.api = api;
					for (const pending of this.pendingTabs) {
						api.addTab(
							pending.viewId,
							pending.initialAgentId,
							pending.restoreSessionId,
							pending.freshPlacementKey,
							pending.initialCwd,
						);
					}
					this.pendingTabs = [];
					if (this.activeTabId) {
						api.activateTab(this.activeTabId);
					}
					if (this.isExpandedState) {
						api.setExpanded(true);
					}
				}}
			/>,
		);
	}

	/** Flush last size/position to settings (quit / unload). */
	persistLayoutNow(): void {
		this.persistLayout?.();
	}

	addTab(
		instanceId: string,
		initialExpanded: boolean,
		initialAgentId?: string,
		explicitViewId?: string,
		restoreSessionId?: string,
		freshPlacementKey?: string,
		initialCwd?: string,
	): FloatingTabContainer {
		const container = new FloatingTabContainer(
			this,
			instanceId,
			explicitViewId,
		);
		this.tabs.set(container.viewId, container);
		this.activeTabId = container.viewId;

		const spec: TabPanelSpec = {
			viewId: container.viewId,
			initialAgentId,
			restoreSessionId,
			freshPlacementKey,
			initialCwd,
		};
		if (this.api) {
			this.api.addTab(
				spec.viewId,
				spec.initialAgentId,
				spec.restoreSessionId,
				spec.freshPlacementKey,
				spec.initialCwd,
			);
			this.api.activateTab(spec.viewId);
		} else {
			this.pendingTabs.push(spec);
		}

		if (initialExpanded) {
			this.expand();
			this.focusActiveInput(container.viewId);
		}

		this.plugin.viewRegistry.register(container);
		this.plugin.viewRegistry.setFocused(container.viewId);
		return container;
	}

	removeTab(viewId: string): void {
		const container = this.tabs.get(viewId);
		if (!container) return;

		this.tabs.delete(viewId);
		this.plugin.viewRegistry.unregisterInstance(container);
		container.setCallbacks(null);
		this.api?.removeTab(viewId);

		if (this.tabs.size === 0) {
			this.unmount();
			this.plugin.clearFloatingTabbedShell(this);
			return;
		}

		if (this.activeTabId === viewId) {
			const nextId = this.tabs.keys().next().value as string;
			this.activeTabId = nextId;
			this.api?.activateTab(nextId);
			this.plugin.viewRegistry.setFocused(nextId);
		}
	}

	activateTab(viewId: string): void {
		if (!this.tabs.has(viewId)) return;
		this.activeTabId = viewId;
		this.api?.activateTab(viewId);
	}

	expand(): void {
		const wasCollapsed = !this.isExpandedState;
		this.isExpandedState = true;
		this.api?.setExpanded(true);
		if (wasCollapsed) {
			this.focusActiveInput();
		}
	}

	collapse(): void {
		this.isExpandedState = false;
		this.api?.setExpanded(false);
	}

	isExpanded(): boolean {
		return this.isExpandedState;
	}

	focusActiveInput(viewId?: string): void {
		const targetId = viewId ?? this.activeTabId ?? undefined;
		scheduleChatComposerFocus(() =>
			queryChatComposerTextarea(
				this.api?.getWindowEl() ?? this.containerEl,
				targetId,
			),
		);
	}

	setRegistryFocused(viewId: string): void {
		this.plugin.viewRegistry.setFocused(viewId);
	}

	markFocused(focused: boolean): void {
		this.containerEl.classList.toggle("is-focused", focused);
	}

	hasFocus(viewId: string): boolean {
		if (!this.isExpandedState || this.activeTabId !== viewId) return false;
		const windowEl = this.api?.getWindowEl() ?? this.containerEl;
		return windowEl.contains(activeDocument.activeElement);
	}

	getContainerEl(): HTMLElement {
		return this.api?.getWindowEl() ?? this.containerEl;
	}

	bumpTitles(): void {
		this.api?.bumpTitles();
	}

	unmount(): void {
		this.persistLayoutNow();
		const containers = Array.from(this.tabs.values());
		this.tabs.clear();
		for (const container of containers) {
			this.plugin.viewRegistry.unregisterInstance(container);
		}
		if (this.root) {
			this.root.unmount();
			this.root = null;
		}
		this.api = null;
		this.containerEl.remove();
	}

	closeWindow(): void {
		this.unmount();
		this.plugin.clearFloatingTabbedShell(this);
	}

	/** Dock every tab in this window into the sidebar (sequential). */
	async dockAllTabs(): Promise<void> {
		const viewIds = [...this.tabs.keys()];
		for (const viewId of viewIds) {
			if (!this.tabs.has(viewId)) continue;
			await this.plugin.dockChat(viewId);
		}
	}

	getTabCount(): number {
		return this.tabs.size;
	}
}

// ============================================================
// FloatingChatComponent (standalone window)
// ============================================================

interface FloatingChatComponentProps {
	plugin: AgentClientPlugin;
	viewId: string;
	initialExpanded?: boolean;
	initialPosition?: { x: number; y: number };
	/** Agent to launch (from an agent button's pin); default agent when omitted. */
	initialAgentId?: string;
	initialCwd?: string;
	initialRestoreSessionId?: string;
	freshPlacementKey?: string;
	onRegisterCallbacks?: (callbacks: ChatPanelCallbacks) => void;
	onRegisterExpanded?: (setExpanded: (expanded: boolean) => void) => void;
	onExpandedChange?: (expanded: boolean) => void;
	onContainerRef?: (el: HTMLDivElement | null) => void;
	onRegisterPersist?: (persist: (() => void) | null) => void;
}

function FloatingChatComponent({
	plugin,
	viewId,
	initialExpanded = false,
	initialPosition,
	initialAgentId,
	initialCwd,
	initialRestoreSessionId,
	freshPlacementKey,
	onRegisterCallbacks,
	onRegisterExpanded,
	onExpandedChange,
	onContainerRef,
	onRegisterPersist,
}: FloatingChatComponentProps) {
	// ============================================================
	// Services (owned by FloatingViewContainer, created here for context)
	// ============================================================
	const acpClient = useMemo(
		() => plugin.getOrCreateAcpClient(viewId),
		[plugin, viewId],
	);

	const vaultService = useMemo(() => new VaultService(plugin), [plugin]);

	// Cleanup VaultService when component unmounts
	useEffect(() => {
		return () => {
			vaultService.destroy();
		};
	}, [vaultService]);

	// ============================================================
	// Context Value
	// ============================================================
	const contextValue = useMemo(
		() => ({
			plugin,
			acpClient,
			vaultService,
			settingsService: plugin.settingsService,
		}),
		[plugin, acpClient, vaultService],
	);

	// ============================================================
	// UI State (View-Specific)
	// ============================================================
	const [isExpanded, setIsExpanded] = useState(initialExpanded);

	// Register setIsExpanded with the class so it can call expand/collapse directly
	useEffect(() => {
		onRegisterExpanded?.(setIsExpanded);
	}, [onRegisterExpanded]);

	const [containerEl, setContainerEl] = useState<HTMLDivElement | null>(null);
	const [size, setSize] = useState(() => {
		return getInitialFloatingLayout(plugin, initialPosition).size;
	});
	const [position, setPosition] = useState(() => {
		return getInitialFloatingLayout(plugin, initialPosition).position;
	});
	const [isDragging, setIsDragging] = useState(false);
	const dragOffset = useRef({ x: 0, y: 0 });
	const dragMinTopRef = useRef(0);
	const containerRef = useRef<HTMLDivElement | null>(null);

	// Keep containerEl in sync after the object ref attaches.
	useLayoutEffect(() => {
		setContainerEl(containerRef.current);
	});

	usePersistFloatingLayout(plugin, size, position, onRegisterPersist);

	const presenceLatch = useCreateFloatingPresenceLatch();
	useFloatingIdleOpacity(plugin, containerEl, isExpanded, presenceLatch);

	// Notify parent of expanded state changes
	useEffect(() => {
		onExpandedChange?.(isExpanded);
	}, [isExpanded, onExpandedChange]);

	// Keep refs up-to-date for viewport resize handler
	const positionRef = useRef(position);
	const sizeRef = useRef(size);
	useEffect(() => {
		positionRef.current = position;
	}, [position]);
	useEffect(() => {
		sizeRef.current = size;
	}, [size]);

	// Fit to viewport on expand, and re-fit whenever the viewport resizes
	useEffect(() => {
		if (!isExpanded) return;

		const adjust = () => {
			const { position: newPos, size: newSize } = fitToViewport(
				positionRef.current.x,
				positionRef.current.y,
				sizeRef.current.width,
				sizeRef.current.height,
			);
			if (
				newSize.width !== sizeRef.current.width ||
				newSize.height !== sizeRef.current.height
			) {
				setSize(newSize);
			}
			if (
				newPos.x !== positionRef.current.x ||
				newPos.y !== positionRef.current.y
			) {
				setPosition(newPos);
			}
		};

		adjust();
		window.addEventListener("resize", adjust);
		return () => window.removeEventListener("resize", adjust);
	}, [isExpanded]);

	// Notify parent of container ref
	useEffect(() => {
		onContainerRef?.(containerRef.current);
	}, [onContainerRef, isExpanded]); // re-notify when expanded changes (containerRef may change)

	// Handlers for window management
	const handleOpenNewFloatingChat = useCallback(() => {
		// Open new window with 30px offset from current position, clamped to viewport
		// (In tabs mode, openNewFloatingChat adds a tab instead — no offset used.)
		plugin.openNewFloatingChat(
			true,
			clampPosition(
				position.x - 30,
				position.y - 30,
				size.width,
				size.height,
			),
		);
	}, [plugin, position, size.width, size.height]);

	const handleMinimizeWindow = useCallback(() => {
		setIsExpanded(false);
	}, []);

	const handleCloseWindow = useCallback(() => {
		plugin.closeFloatingChat(viewId);
	}, [plugin, viewId]);

	// Sync manual resizing with state
	useEffect(() => {
		if (!isExpanded || !containerRef.current) return;

		const observer = new ResizeObserver((entries) => {
			for (const entry of entries) {
				const { width, height } = entry.contentRect;
				// Only update if significantly different to avoid loops
				if (
					Math.abs(width - size.width) > 5 ||
					Math.abs(height - size.height) > 5
				) {
					setSize({ width, height });
				}
			}
		});

		observer.observe(containerRef.current);
		return () => observer.disconnect();
	}, [isExpanded, size.width, size.height]);

	// ============================================================
	// Dragging Logic (View-Specific)
	// ============================================================
	const onMouseDown = useCallback(
		(e: React.MouseEvent) => {
			if (!containerRef.current) return;
			setIsDragging(true);
			dragMinTopRef.current = getFloatingWindowTopInset();
			dragOffset.current = {
				x: e.clientX - position.x,
				y: e.clientY - position.y,
			};
		},
		[position],
	);

	useEffect(() => {
		const onMouseMove = (e: MouseEvent) => {
			if (!isDragging) return;
			setPosition(
				clampPosition(
					e.clientX - dragOffset.current.x,
					e.clientY - dragOffset.current.y,
					size.width,
					size.height,
					dragMinTopRef.current,
				),
			);
		};

		const onMouseUp = () => {
			setIsDragging(false);
		};

		if (isDragging) {
			window.addEventListener("mousemove", onMouseMove);
			window.addEventListener("mouseup", onMouseUp);
		}

		return () => {
			window.removeEventListener("mousemove", onMouseMove);
			window.removeEventListener("mouseup", onMouseUp);
		};
	}, [isDragging, size.width, size.height]);

	// ============================================================
	// Render
	// ============================================================
	return (
		<div
			ref={containerRef}
			className="agent-client-floating-window"
			style={{
				left: position.x,
				top: position.y,
				width: size.width,
				height: size.height,
				display: isExpanded ? undefined : "none",
			}}
		>
			<FloatingPresenceProvider latch={presenceLatch}>
				<ChatContextProvider value={contextValue}>
					<ChatPanel
						variant="floating"
						viewId={viewId}
						initialAgentId={initialAgentId}
						initialCwd={initialCwd}
						initialRestoreSessionId={initialRestoreSessionId}
						freshPlacementKey={freshPlacementKey}
						onRegisterCallbacks={onRegisterCallbacks}
						onMinimize={handleMinimizeWindow}
						onClose={handleCloseWindow}
						onOpenNewWindow={handleOpenNewFloatingChat}
						onFloatingHeaderMouseDown={onMouseDown}
						containerEl={containerEl}
					/>
				</ChatContextProvider>
			</FloatingPresenceProvider>
		</div>
	);
}

// ============================================================
// FloatingTabbedShellComponent
// ============================================================

interface FloatingTabbedShellComponentProps {
	plugin: AgentClientPlugin;
	initialExpanded: boolean;
	initialPosition?: { x: number; y: number };
	getTabContainer: (viewId: string) => FloatingTabContainer | null;
	onCloseTab: (viewId: string) => void;
	onCloseWindow: () => void;
	onOpenNewTab: () => void;
	onDockAllTabs: () => void;
	onExpandedChange: (expanded: boolean) => void;
	onActiveTabChange: (viewId: string | null) => void;
	onRegisterApi: (api: FloatingTabbedShellApi) => void;
	onRegisterPersist?: (persist: (() => void) | null) => void;
}

function FloatingTabPanel({
	plugin,
	viewId,
	initialAgentId,
	initialCwd,
	restoreSessionId,
	freshPlacementKey,
	isActive,
	onRegisterCallbacks,
	onSessionTitleChanged,
	onRegisterShowMenu,
	onOpenNewTab,
	onDockAllTabs,
	onFloatingHeaderMouseDown,
}: {
	plugin: AgentClientPlugin;
	viewId: string;
	initialAgentId?: string;
	initialCwd?: string;
	restoreSessionId?: string;
	freshPlacementKey?: string;
	isActive: boolean;
	onRegisterCallbacks: (callbacks: ChatPanelCallbacks) => void;
	onSessionTitleChanged: () => void;
	onRegisterShowMenu: (
		tabViewId: string,
		showMenu: ((e: React.MouseEvent<HTMLElement>) => void) | null,
	) => void;
	onOpenNewTab: () => void;
	onDockAllTabs?: () => void;
	onFloatingHeaderMouseDown: (e: React.MouseEvent) => void;
}) {
	const acpClient = useMemo(
		() => plugin.getOrCreateAcpClient(viewId),
		[plugin, viewId],
	);
	const vaultService = useMemo(() => new VaultService(plugin), [plugin]);
	useEffect(() => {
		return () => {
			vaultService.destroy();
		};
	}, [vaultService]);

	const contextValue = useMemo(
		() => ({
			plugin,
			acpClient,
			vaultService,
			settingsService: plugin.settingsService,
		}),
		[plugin, acpClient, vaultService],
	);

	const panelRef = useRef<HTMLDivElement>(null);
	const [containerEl, setContainerEl] = useState<HTMLDivElement | null>(null);
	useEffect(() => {
		setContainerEl(panelRef.current);
	}, []);

	return (
		<div
			ref={panelRef}
			data-view-id={viewId}
			className={
				isActive
					? "agent-client-floating-tab-panel is-active"
					: "agent-client-floating-tab-panel"
			}
			hidden={!isActive}
		>
			<ChatContextProvider value={contextValue}>
				<ChatPanel
					variant="floating"
					viewId={viewId}
					initialAgentId={initialAgentId}
					initialCwd={initialCwd}
					initialRestoreSessionId={restoreSessionId}
					freshPlacementKey={freshPlacementKey}
					onRegisterCallbacks={onRegisterCallbacks}
					onSessionTitleChanged={onSessionTitleChanged}
					floatingWindowControlsInTabBar
					onRegisterShowMenu={(showMenu) => {
						onRegisterShowMenu(viewId, showMenu);
					}}
					onOpenNewWindow={onOpenNewTab}
					onDockAllTabs={onDockAllTabs}
					onFloatingHeaderMouseDown={onFloatingHeaderMouseDown}
					containerEl={containerEl}
				/>
			</ChatContextProvider>
		</div>
	);
}

export function FloatingChatTab({
	plugin,
	viewId,
	label,
	status,
	isActive,
	unread,
	pinned,
	sessionId,
	pinCreateIfMissing,
	onSelect,
	onClose,
}: {
	plugin: AgentClientPlugin;
	viewId: string;
	label: string;
	status: SessionStatus;
	isActive: boolean;
	unread: boolean;
	pinned: boolean;
	sessionId: string | null;
	pinCreateIfMissing?: { agentId: string; cwd: string; title?: string };
	onSelect: () => void;
	onClose: () => void;
}) {
	const pinRef = useRef<HTMLSpanElement>(null);
	useEffect(() => {
		if (pinRef.current) setIcon(pinRef.current, "pin");
	}, [pinned]);

	const handleUnpinAndClose = useCallback(() => {
		if (pinned && sessionId) {
			void plugin.settingsService.setSessionPinned(sessionId, false);
		}
		onClose();
	}, [pinned, sessionId, plugin, onClose]);

	const handlePinnedShortPress = useCallback(() => {
		new Notice("Hold × to unpin and close.");
	}, []);

	const closePress = useLongPress(
		pinned ? handlePinnedShortPress : onClose,
		pinned ? handleUnpinAndClose : onClose,
	);

	const handleMouseDown = (e: React.MouseEvent) => {
		if (e.button !== 1) return;
		e.preventDefault();
		e.stopPropagation();
		if (!pinned) onClose();
	};

	const handleContextMenu = useCallback(
		(e: React.MouseEvent) => {
			e.preventDefault();
			e.stopPropagation();
			const menu = new Menu();
			menu.addItem((item) => {
				item.setTitle("Dock this chat")
					.setIcon("panel-right")
					.onClick(() => {
						void plugin.dockChat(viewId);
					});
			});
			menu.addSeparator();
			addPinSessionMenuItem(
				menu,
				plugin,
				sessionId,
				pinCreateIfMissing,
			);
			menu.showAtPosition({ x: e.clientX, y: e.clientY });
		},
		[plugin, sessionId, pinCreateIfMissing, viewId],
	);

	const dockHint = " Drag onto the sidebar or editor to dock.";
	const closeLabel = !pinned
		? "Close tab"
		: closePress.armed
			? "Release to unpin and close"
			: "Hold to unpin and close";
	return (
		<div
			className={`agent-client-floating-tab${isActive ? " is-active" : ""}${
				unread ? " is-unread" : ""
			}${pinned ? " is-pinned" : ""}`}
			draggable
			onDragStart={(e) => {
				e.stopPropagation();
				beginPlacementDrag(e.dataTransfer, {
					viewId,
					origin: "floating",
				});
			}}
			onClick={onSelect}
			onMouseDown={handleMouseDown}
			onContextMenu={handleContextMenu}
			title={`${label} — ${sessionStatusLabel(status)}${pinned ? " (pinned)" : ""}.${dockHint}`}
		>
			<SessionStatusIcon status={status} unread={unread} />
			{pinned && (
				<span
					ref={pinRef}
					className="agent-client-floating-tab-pin"
					aria-hidden
				/>
			)}
			<span className="agent-client-floating-tab-label">{label}</span>
			<button
				type="button"
				className={`agent-client-floating-tab-close${
					closePress.armed ? " is-armed" : ""
				}`}
				title={closeLabel}
				aria-label={closeLabel}
				onPointerDown={(e) => {
					e.stopPropagation();
					closePress.onPointerDown(e);
				}}
				onPointerUp={(e) => {
					e.stopPropagation();
					closePress.onPointerUp(e);
				}}
				onPointerLeave={closePress.onPointerLeave}
				onPointerCancel={closePress.onPointerLeave}
				onClick={(e) => {
					e.stopPropagation();
					if (e.detail === 0) {
						if (pinned) {
							handlePinnedShortPress();
						} else {
							onClose();
						}
					}
				}}
			>
				×
			</button>
		</div>
	);
}

function FloatingTabbedShellComponent({
	plugin,
	initialExpanded,
	initialPosition,
	getTabContainer,
	onCloseTab,
	onCloseWindow,
	onOpenNewTab,
	onDockAllTabs,
	onExpandedChange,
	onActiveTabChange,
	onRegisterApi,
	onRegisterPersist,
}: FloatingTabbedShellComponentProps) {
	// Re-render tab strip when session status / titles change (same pattern as Session Manager).
	useSyncExternalStore(
		plugin.viewRegistry.subscribe,
		plugin.viewRegistry.getSnapshot,
		plugin.viewRegistry.getSnapshot,
	);
	const settings = useSettings(plugin);
	const [isExpanded, setIsExpanded] = useState(initialExpanded);
	const [tabs, setTabs] = useState<TabPanelSpec[]>([]);
	const [activeTabId, setActiveTabId] = useState<string | null>(null);
	const [titleVersion, setTitleVersion] = useState(0);
	const [size, setSize] = useState(() => {
		return getInitialFloatingLayout(plugin, initialPosition).size;
	});
	const [position, setPosition] = useState(() => {
		return getInitialFloatingLayout(plugin, initialPosition).position;
	});
	const [isDragging, setIsDragging] = useState(false);
	const dragOffset = useRef({ x: 0, y: 0 });
	const dragMinTopRef = useRef(0);
	const containerRef = useRef<HTMLDivElement | null>(null);
	const [containerEl, setContainerEl] = useState<HTMLDivElement | null>(null);
	const activeTabIdRef = useRef<string | null>(null);
	const isExpandedRef = useRef(isExpanded);
	const showMenuByTabRef = useRef(
		new Map<string, (e: React.MouseEvent<HTMLElement>) => void>(),
	);

	// Keep containerEl in sync after the object ref attaches.
	useLayoutEffect(() => {
		setContainerEl(containerRef.current);
	});

	usePersistFloatingLayout(plugin, size, position, onRegisterPersist);

	const presenceLatch = useCreateFloatingPresenceLatch();
	useFloatingIdleOpacity(plugin, containerEl, isExpanded, presenceLatch);

	const registerTabShowMenu = useCallback(
		(
			tabViewId: string,
			showMenu: ((e: React.MouseEvent<HTMLElement>) => void) | null,
		) => {
			if (showMenu) {
				showMenuByTabRef.current.set(tabViewId, showMenu);
			} else {
				showMenuByTabRef.current.delete(tabViewId);
			}
		},
		[],
	);

	const handleTabBarShowMenu = useCallback(
		(e: React.MouseEvent<HTMLButtonElement>) => {
			e.stopPropagation();
			const tabId = activeTabIdRef.current;
			if (!tabId) return;
			showMenuByTabRef.current.get(tabId)?.(e);
		},
		[],
	);

	const handleTabBarOpenHistory = useCallback(
		(e: React.MouseEvent<HTMLButtonElement>) => {
			e.stopPropagation();
			const tabId = activeTabIdRef.current;
			if (!tabId) return;
			getTabContainer(tabId)?.openSessionHistory();
		},
		[getTabContainer],
	);

	useEffect(() => {
		activeTabIdRef.current = activeTabId;
		onActiveTabChange(activeTabId);
	}, [activeTabId, onActiveTabChange]);

	useEffect(() => {
		isExpandedRef.current = isExpanded;
		onExpandedChange(isExpanded);
	}, [isExpanded, onExpandedChange]);

	const positionRef = useRef(position);
	const sizeRef = useRef(size);
	useEffect(() => {
		positionRef.current = position;
	}, [position]);
	useEffect(() => {
		sizeRef.current = size;
	}, [size]);

	useEffect(() => {
		if (!isExpanded) return;
		const adjust = () => {
			const { position: newPos, size: newSize } = fitToViewport(
				positionRef.current.x,
				positionRef.current.y,
				sizeRef.current.width,
				sizeRef.current.height,
			);
			if (
				newSize.width !== sizeRef.current.width ||
				newSize.height !== sizeRef.current.height
			) {
				setSize(newSize);
			}
			if (
				newPos.x !== positionRef.current.x ||
				newPos.y !== positionRef.current.y
			) {
				setPosition(newPos);
			}
		};
		adjust();
		window.addEventListener("resize", adjust);
		return () => window.removeEventListener("resize", adjust);
	}, [isExpanded]);

	useEffect(() => {
		if (!isExpanded || !containerRef.current) return;
		const observer = new ResizeObserver((entries) => {
			for (const entry of entries) {
				const { width, height } = entry.contentRect;
				if (
					Math.abs(width - size.width) > 5 ||
					Math.abs(height - size.height) > 5
				) {
					setSize({ width, height });
				}
			}
		});
		observer.observe(containerRef.current);
		return () => observer.disconnect();
	}, [isExpanded, size.width, size.height]);

	const onMouseDown = useCallback(
		(e: React.MouseEvent) => {
			if (!containerRef.current) return;
			// Don't start a drag from interactive tab controls.
			const target = e.target as HTMLElement | null;
			if (
				target?.closest(
					".agent-client-floating-tab, .agent-client-floating-tab-add, .agent-client-floating-tab-bar-actions, .agent-client-floating-tab-bar-actions button",
				)
			) {
				return;
			}
			setIsDragging(true);
			dragMinTopRef.current = getFloatingWindowTopInset();
			dragOffset.current = {
				x: e.clientX - position.x,
				y: e.clientY - position.y,
			};
		},
		[position],
	);

	useEffect(() => {
		if (!isDragging) return;
		const onMouseMove = (e: MouseEvent) => {
			setPosition(
				clampPosition(
					e.clientX - dragOffset.current.x,
					e.clientY - dragOffset.current.y,
					size.width,
					size.height,
					dragMinTopRef.current,
				),
			);
		};
		const onMouseUp = () => setIsDragging(false);
		window.addEventListener("mousemove", onMouseMove);
		window.addEventListener("mouseup", onMouseUp);
		return () => {
			window.removeEventListener("mousemove", onMouseMove);
			window.removeEventListener("mouseup", onMouseUp);
		};
	}, [isDragging, size.width, size.height]);

	useEffect(() => {
		const api: FloatingTabbedShellApi = {
			addTab: (
				viewId,
				initialAgentId,
				restoreSessionId,
				freshPlacementKey,
				initialCwd,
			) => {
				setTabs((prev) => {
					if (prev.some((t) => t.viewId === viewId)) return prev;
					return [
						...prev,
						{
							viewId,
							initialAgentId,
							restoreSessionId,
							freshPlacementKey,
							initialCwd,
						},
					];
				});
				activeTabIdRef.current = viewId;
				setActiveTabId(viewId);
			},
			removeTab: (viewId) => {
				setTabs((prev) => {
					const next = prev.filter((t) => t.viewId !== viewId);
					setActiveTabId((current) => {
						if (current !== viewId) return current;
						const nextId =
							next.length > 0
								? next[next.length - 1].viewId
								: null;
						activeTabIdRef.current = nextId;
						return nextId;
					});
					return next;
				});
			},
			activateTab: (viewId) => {
				activeTabIdRef.current = viewId;
				setActiveTabId(viewId);
			},
			setExpanded: setIsExpanded,
			bumpTitles: () => setTitleVersion((v) => v + 1),
			focusActiveInput: (viewId) => {
				const root = containerRef.current;
				const targetId = viewId ?? activeTabIdRef.current;
				const textarea = queryChatComposerTextarea(root, targetId);
				if (textarea) {
					focusChatComposerTextarea(textarea);
				}
			},
			getWindowEl: () => containerRef.current,
			isExpanded: () => isExpandedRef.current,
		};
		onRegisterApi(api);
	}, [onRegisterApi]);

	const handleSelectTab = useCallback(
		(viewId: string) => {
			activeTabIdRef.current = viewId;
			setActiveTabId(viewId);
			plugin.viewRegistry.setFocused(viewId);
			scheduleChatComposerFocus(() =>
				queryChatComposerTextarea(containerRef.current, viewId),
			);
		},
		[plugin],
	);

	const handleMinimize = useCallback(() => {
		setIsExpanded(false);
	}, []);

	// Stable so ChatPanel's title-update effect does not re-fire on every shell
	// render (an inline arrow here loops with setTitleVersion).
	const handleSessionTitleChanged = useCallback(
		() => setTitleVersion((v) => v + 1),
		[],
	);

	// titleVersion forces label refresh when session titles change
	void titleVersion;

	return (
		<div
			ref={containerRef}
			className="agent-client-floating-window agent-client-floating-window-tabbed"
			style={{
				left: position.x,
				top: position.y,
				width: size.width,
				height: size.height,
				display: isExpanded ? undefined : "none",
			}}
		>
			<FloatingPresenceProvider latch={presenceLatch}>
				<div
					className="agent-client-floating-tab-bar"
					onMouseDown={onMouseDown}
				>
					<div className="agent-client-floating-tab-list">
						{tabs.map((tab) => {
							const container = getTabContainer(tab.viewId);
							const label =
								container?.getSessionTitle() ??
								container?.getDisplayName() ??
								"Chat";
							const status =
								container?.getSessionStatus() ?? "disconnected";
							const sessionId = container?.getSessionId();
							const pinned = sessionId
								? isSessionPinned(
										settings.savedSessions ?? [],
										sessionId,
									)
								: false;
							return (
								<FloatingChatTab
									key={tab.viewId}
									plugin={plugin}
									viewId={tab.viewId}
									label={label}
									status={status}
									isActive={tab.viewId === activeTabId}
									unread={plugin.viewRegistry.isUnread(
										tab.viewId,
									)}
									pinned={pinned}
									sessionId={sessionId ?? null}
									pinCreateIfMissing={container?.getPinSessionCreateIfMissing()}
									onSelect={() =>
										handleSelectTab(tab.viewId)
									}
									onClose={() => onCloseTab(tab.viewId)}
								/>
							);
						})}
						<HeaderButton
							iconName="plus"
							tooltip="Open new tab"
							className="agent-client-floating-tab-add"
							onClick={(e) => {
								e.stopPropagation();
								onOpenNewTab();
							}}
						/>
					</div>
					<div className="agent-client-floating-tab-bar-actions">
						<FloatingTransparencyLockButton
							plugin={plugin}
							className="agent-client-floating-tab-bar-action"
						/>
						<HeaderButton
							iconName="history"
							tooltip="Session history"
							className="agent-client-floating-tab-bar-action"
							onClick={handleTabBarOpenHistory}
						/>
						<HeaderButton
							iconName="more-vertical"
							tooltip="More"
							className="agent-client-floating-tab-bar-action"
							onClick={handleTabBarShowMenu}
						/>
						<WindowMinimizeCloseButton
							onMinimize={handleMinimize}
							onCloseAll={onCloseWindow}
							className="agent-client-floating-tab-bar-action"
						/>
					</div>
				</div>
				<div className="agent-client-floating-tab-panels">
					{tabs.map((tab) => (
						<FloatingTabPanel
							key={tab.viewId}
							plugin={plugin}
							viewId={tab.viewId}
							initialAgentId={tab.initialAgentId}
							initialCwd={tab.initialCwd}
							restoreSessionId={tab.restoreSessionId}
							freshPlacementKey={tab.freshPlacementKey}
							isActive={tab.viewId === activeTabId}
							onRegisterCallbacks={(cbs) => {
								getTabContainer(tab.viewId)?.setCallbacks(cbs);
							}}
							onSessionTitleChanged={handleSessionTitleChanged}
							onRegisterShowMenu={registerTabShowMenu}
							onOpenNewTab={onOpenNewTab}
							onDockAllTabs={
								tabs.length > 1 ? onDockAllTabs : undefined
							}
							onFloatingHeaderMouseDown={onMouseDown}
						/>
					))}
				</div>
			</FloatingPresenceProvider>
		</div>
	);
}

// ============================================================
// Factory helpers
// ============================================================

/**
 * Create a new standalone floating chat view (multi-window mode).
 */
export function createFloatingChat(
	plugin: AgentClientPlugin,
	instanceId: string,
	initialExpanded = false,
	initialPosition?: { x: number; y: number },
	initialAgentId?: string,
	explicitViewId?: string,
	restoreSessionId?: string,
	freshPlacementKey?: string,
	initialCwd?: string,
): FloatingViewContainer {
	const container = new FloatingViewContainer(
		plugin,
		instanceId,
		explicitViewId,
	);
	container.mount(
		initialExpanded,
		initialPosition,
		initialAgentId,
		restoreSessionId,
		freshPlacementKey,
		initialCwd,
	);
	return container;
}

/**
 * Create a tabbed floating shell and its first tab.
 */
export function createFloatingTabbedShell(
	plugin: AgentClientPlugin,
	instanceId: string,
	initialExpanded = false,
	initialPosition?: { x: number; y: number },
	initialAgentId?: string,
	explicitViewId?: string,
	restoreSessionId?: string,
	freshPlacementKey?: string,
	initialCwd?: string,
): { shell: FloatingTabbedShell; tab: FloatingTabContainer } {
	const shell = new FloatingTabbedShell(
		plugin,
		initialExpanded,
		initialPosition,
	);
	shell.mount();
	const tab = shell.addTab(
		instanceId,
		initialExpanded,
		initialAgentId,
		explicitViewId,
		restoreSessionId,
		freshPlacementKey,
		initialCwd,
	);
	return { shell, tab };
}
