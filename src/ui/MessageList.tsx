import * as React from "react";
const {
	useRef,
	useState,
	useEffect,
	useLayoutEffect,
	useCallback,
	useMemo,
} = React;

import type {
	ChatMessage,
	ElicitationResponse,
	SelectedChatSnippet,
} from "../types/chat";
import type { SessionState } from "../types/session";
import type {
	ToolCallFailureAnalysis,
	TraceVerbosity,
} from "../types/settings";
import type { AcpClient } from "../acp/acp-client";
import type AgentClientPlugin from "../plugin";
import type { IChatViewHost } from "./view-host";
import { Menu, setIcon } from "obsidian";
import {
	computeSelectionPillPosition,
	extractSelectionSnippet,
	getSelectionEndRect,
	isSelectionInsideMessageList,
	type SelectionRect,
} from "../services/chat-selection-context";
import { buildDisplayListItems } from "../services/trace-turn";
import { MessageBubble } from "./MessageBubble";
import { TurnTraceRenderer } from "./TurnTraceRenderer";
import { TurnNavRail } from "./TurnNavRail";
import { useVirtualizer } from "@tanstack/react-virtual";
import { formatHarnessConnectingEmptyState } from "../services/harness-connecting-message";
import { useHarnessBootElapsed } from "../hooks/useHarnessBootElapsed";
import {
	computeJumpToTopVisible,
	isLatestMessageLong,
	readVirtualItemMetrics,
} from "../services/jump-to-top-visibility";
import {
	computeStreamDownwardsSpacerHeight,
	findLastUserDisplayIndex,
	STREAM_DOWNWARDS_MAX_SPACER_PX,
	STREAM_DOWNWARDS_TOP_INSET_PX,
} from "../services/stream-downwards";
import {
	buildTurnNavEntries,
	findActiveTurnIndex,
	findPreviousTurnDurationMs,
	formatTurnSeparatorLabel,
} from "../services/turn-navigation";

// How long (ms) after a tab is re-shown we refuse to shrink measured item
// sizes. Right after re-show the items briefly re-measure small while their
// markdown re-lays-out; recording those shrinks collapses the virtualizer's
// total size, which clamps scrollTop to 0 and loses the position. Riding out
// this window keeps total stable so the scroll position is preserved. (#321)
const SHOW_SETTLE_MS = 500;

/**
 * Props for MessageList component
 */
export interface MessageListProps {
	/** All messages in the current chat session */
	messages: ChatMessage[];
	/** Whether a message is currently being sent */
	isSending: boolean;
	/** Whether the session is ready for user input */
	isSessionReady: boolean;
	/** Whether a session is being restored (load/resume/fork) */
	isRestoringSession: boolean;
	/** Display name of the active agent */
	agentLabel: string;
	/** Active agent id (Antigravity uses a slower first-connect message). */
	agentId?: string;
	/** Session connection state (empty-state connecting copy). */
	sessionState: SessionState;
	/** Epoch ms when the current harness boot started (`session.createdAt`). */
	bootStartedAtMs: number;
	/** Plugin instance */
	plugin: AgentClientPlugin;
	/** View instance for event registration */
	view: IChatViewHost;
	/** Terminal client for output polling */
	terminalClient?: AcpClient;
	/** Active ACP session id (Cursor plan file resolution) */
	sessionId?: string | null;
	traceVerbosity: TraceVerbosity;
	toolCallFailureAnalysis: ToolCallFailureAnalysis;
	showLinkedNotesOnAssistantMessages: boolean;
	/** Anchor newly sent prompts at the top of the viewport so replies stream downwards */
	streamResponsesDownwards?: boolean;
	/** Toggle stream-downwards mode */
	onToggleStreamResponsesDownwards?: () => void;
	/** Callback to approve a permission request */
	onApprovePermission?: (
		requestId: string,
		optionId: string,
	) => Promise<void>;
	/** Callback to respond to an elicitation / interactive question */
	onRespondElicitation?: (
		requestId: string,
		response: ElicitationResponse,
	) => Promise<void>;
	/** Whether a permission request is currently pending */
	hasActivePermission: boolean;
	/** Whether an interactive question is currently pending */
	hasActiveElicitation?: boolean;
	/** Fork a message into a sibling chat. */
	onForkFromMessage?: (messageId: string) => void;
	/** Quick-reply callback (e.g. Approve button on feedback-requested plans). */
	onQuickReply?: (text: string) => void;
	/** Add selected chat text as response context in the composer. */
	onAddSelectionContext?: (
		snippet: Omit<SelectedChatSnippet, "id">,
	) => void;
	/** Optional ref exposing the scrollable message container element. */
	messageContainerRef?: React.MutableRefObject<HTMLDivElement | null>;
}

/**
 * Messages container component with virtualized rendering.
 *
 * Uses @tanstack/react-virtual to only render messages visible in the viewport,
 * dramatically improving performance for long conversations.
 *
 * Handles:
 * - Virtualized message list rendering
 * - Auto-scroll behavior (follows new content when at bottom)
 * - Empty state display
 * - Loading indicator
 */
export function MessageList({
	messages,
	isSending,
	isSessionReady,
	isRestoringSession,
	agentLabel,
	agentId = "",
	sessionState,
	bootStartedAtMs,
	plugin,
	view,
	terminalClient,
	sessionId,
	traceVerbosity,
	toolCallFailureAnalysis,
	showLinkedNotesOnAssistantMessages,
	streamResponsesDownwards = false,
	onToggleStreamResponsesDownwards,
	onApprovePermission,
	onRespondElicitation,
	hasActivePermission,
	hasActiveElicitation = false,
	onForkFromMessage,
	onQuickReply,
	onAddSelectionContext,
	messageContainerRef,
}: MessageListProps) {
	const showConnecting =
		!isSessionReady && !isRestoringSession && sessionState !== "error";
	const bootElapsedMs = useHarnessBootElapsed(
		showConnecting,
		showConnecting ? bootStartedAtMs : null,
	);

	const shellRef = useRef<HTMLDivElement | null>(null);
	const containerRef = useRef<HTMLDivElement | null>(null);
	const pillRef = useRef<HTMLButtonElement | null>(null);
	const setScrollContainerRef = useCallback(
		(el: HTMLDivElement | null) => {
			containerRef.current = el;
			if (messageContainerRef) {
				messageContainerRef.current = el;
			}
		},
		[messageContainerRef],
	);
	const [selectionPill, setSelectionPill] = useState<{
		snippet: Omit<SelectedChatSnippet, "id">;
		left: number;
		top: number;
		endRect: SelectionRect;
	} | null>(null);
	const pointerDownInsideRef = useRef(false);
	const [isAtBottom, setIsAtBottom] = useState(true);
	const isAtBottomRef = useRef(true);
	const streamDownwardsRef = useRef(streamResponsesDownwards);
	streamDownwardsRef.current = streamResponsesDownwards;
	const [viewportHeight, setViewportHeight] = useState(0);
	const viewportHeightRef = useRef(0);
	const [activeTurnIndex, setActiveTurnIndex] = useState(-1);
	const activeTurnIndexRef = useRef(-1);
	const lastAnchoredUserKeyRef = useRef<string | null>(null);
	const lastJumpedLatestKeyRef = useRef<string | null>(null);
	const pendingLatestJumpRef = useRef(false);
	const prevDisplayLengthRef = useRef(0);
	// Jump-to-top chip: mounted for long latest messages; fades in at the top of
	// the viewport when the user scrolls up from the chat bottom near the reply end.
	const [jumpToTopLong, setJumpToTopLong] = useState(false);
	const [jumpToTopVisible, setJumpToTopVisible] = useState(false);
	const jumpToTopLongRef = useRef(false);
	const jumpToTopVisibleRef = useRef(false);
	const prevIsSendingRef = useRef(false);
	// Last measured height per message id. Used to keep the virtualizer's total
	// size stable while the tab is hidden (display:none) so scrollTop isn't
	// clamped to 0 and the position survives a tab switch. (#321)
	const sizeCacheRef = useRef<Map<string, number>>(new Map());
	// Whether the view was last seen hidden (display:none), and the end of the
	// post-show "settle" window during which we refuse to shrink the size cache
	// (see SHOW_SETTLE_MS). Together these suppress the transient total-size
	// collapse that would otherwise clamp scrollTop to 0 on re-show. (#321)
	const wasHiddenRef = useRef(false);
	const settleUntilRef = useRef(0);

	const displayItems = useMemo(
		() => buildDisplayListItems(messages, traceVerbosity),
		[messages, traceVerbosity],
	);

	// ============================================================
	// Virtualizer
	// ============================================================
	const virtualizer = useVirtualizer({
		count: displayItems.length,
		getScrollElement: () => containerRef.current,
		estimateSize: () => 80,
		overscan: 5,
		getItemKey: (index) => displayItems[index]?.key ?? String(index),
		measureElement: (element) => {
			const el = element as HTMLElement;
			const id = el.getAttribute("data-msg-id");
			const cached = id ? sizeCacheRef.current.get(id) : undefined;
			// Hidden (display:none): the item is detached from layout
			// (offsetParent === null) and would measure 0. Remember we were
			// hidden and return the last known size so the total size doesn't
			// collapse on the hidden side. (#321)
			if (el.offsetParent === null) {
				wasHiddenRef.current = true;
				return cached || 80;
			}
			// First measure after re-show: open the settle window. Opening it
			// here (rather than from a separate observer) makes this very call
			// guarded too, regardless of observer firing order. (#321)
			if (wasHiddenRef.current) {
				wasHiddenRef.current = false;
				settleUntilRef.current = performance.now() + SHOW_SETTLE_MS;
			}
			const measured = el.getBoundingClientRect().height;
			// Inside the settle window, never shrink: return the larger of the
			// fresh and cached heights and don't record it, so getTotalSize()
			// stays stable and scrollTop isn't clamped to 0 on re-show. Genuine
			// shrinks are accepted again once the window expires. (#321)
			if (
				cached !== undefined &&
				performance.now() < settleUntilRef.current
			) {
				return Math.max(measured, cached);
			}
			if (id && measured > 0) sizeCacheRef.current.set(id, measured);
			return measured || cached || 80;
		},
	});

	// Suppress scroll position correction when user has scrolled up or when
	// stream-downwards mode is active so responses stream downwards in place.
	virtualizer.shouldAdjustScrollPositionOnItemSizeChange = () =>
		!streamDownwardsRef.current && isAtBottomRef.current;

	const prevTraceVerbosityRef = useRef(traceVerbosity);
	useEffect(() => {
		if (prevTraceVerbosityRef.current !== traceVerbosity) {
			prevTraceVerbosityRef.current = traceVerbosity;
			sizeCacheRef.current.clear();
			virtualizer.measure();
		}
	}, [traceVerbosity, virtualizer]);

	const totalVirtualSize = virtualizer.getTotalSize();

	const getTurnItemStart = useCallback(
		(displayIndex: number): number | undefined => {
			// Read cached virtual measurements directly (populated by
			// getTotalSize() above) instead of getOffsetForIndex(), which calls
			// getMaxScrollOffset() and forces a synchronous
			// scrollHeight/clientHeight layout read during render.
			return virtualizer.measurementsCache[displayIndex]?.start;
		},
		[virtualizer],
	);

	const turnEntries = useMemo(
		() =>
			buildTurnNavEntries(
				displayItems,
				getTurnItemStart,
				totalVirtualSize,
			),
		[displayItems, getTurnItemStart, totalVirtualSize],
	);

	const firstUserKey = turnEntries[0]?.key ?? null;

	const lastUserIndex = useMemo(
		() => findLastUserDisplayIndex(displayItems),
		[displayItems],
	);
	const lastUserStart =
		lastUserIndex >= 0 ? (getTurnItemStart(lastUserIndex) ?? -1) : -1;
	const latestItemIndex = displayItems.length - 1;
	const latestItemStart =
		latestItemIndex >= 0 ? (getTurnItemStart(latestItemIndex) ?? -1) : -1;
	const hasReplyForTurn =
		lastUserIndex >= 0 && latestItemIndex > lastUserIndex;
	const spacerAnchorStart =
		!isSending || lastUserIndex < 0
			? -1
			: hasReplyForTurn && latestItemStart >= 0
				? latestItemStart
				: lastUserStart;

	const spacerHeight = computeStreamDownwardsSpacerHeight({
		enabled: streamResponsesDownwards && isSending && lastUserIndex >= 0,
		clientHeight: viewportHeight,
		lastUserStart,
		anchorStart: spacerAnchorStart,
		totalContentHeight: totalVirtualSize,
		loadingIndicatorHeight: isSending ? 36 : 0,
		topInsetPx: hasReplyForTurn ? 0 : STREAM_DOWNWARDS_TOP_INSET_PX,
		maxSpacerPx: hasReplyForTurn
			? undefined
			: STREAM_DOWNWARDS_MAX_SPACER_PX,
	});

	// ============================================================
	// Scroll management
	// ============================================================

	/**
	 * Check if the scroll position is near the bottom.
	 */
	const checkIfAtBottom = useCallback(() => {
		const container = containerRef.current;
		if (!container) return true;

		const threshold = 35;
		const isNearBottom =
			container.scrollTop + container.clientHeight >=
			container.scrollHeight - threshold;
		isAtBottomRef.current = isNearBottom;
		setIsAtBottom(isNearBottom);
		return isNearBottom;
	}, []);

	const updateJumpToTop = useCallback(() => {
		const container = containerRef.current;
		if (!container) return;
		const inner = container.querySelector<HTMLElement>(
			".agent-client-virtual-list-inner",
		);
		const lastIndex = displayItems.length - 1;
		if (lastIndex < 0) {
			if (jumpToTopLongRef.current) {
				jumpToTopLongRef.current = false;
				setJumpToTopLong(false);
			}
			if (jumpToTopVisibleRef.current) {
				jumpToTopVisibleRef.current = false;
				setJumpToTopVisible(false);
			}
			return;
		}

		const lastKey = displayItems[lastIndex]?.key;
		const renderedItems =
			inner?.querySelectorAll<HTMLElement>(".agent-client-virtual-item");
		const lastItemByKey = lastKey
			? inner?.querySelector<HTMLElement>(`[data-msg-id="${lastKey}"]`)
			: null;
		const lastItem =
			lastItemByKey ??
			renderedItems?.[(renderedItems?.length ?? 1) - 1];
		const metrics = readVirtualItemMetrics(lastItem);
		if (!metrics) {
			if (jumpToTopLongRef.current) {
				jumpToTopLongRef.current = false;
				setJumpToTopLong(false);
			}
			if (jumpToTopVisibleRef.current) {
				jumpToTopVisibleRef.current = false;
				setJumpToTopVisible(false);
			}
			return;
		}

		// `translateY` is relative to `.agent-client-virtual-list-inner`, which
		// starts below the scroll container's top padding (16px). Add that offset
		// so `itemStart` matches `scrollTop` coordinates and Jump to top does not
		// pop up over a reply already aligned at the top edge.
		const innerOffsetTop = inner?.offsetTop ?? 0;
		const itemStart = metrics.itemStart + innerOffsetTop;
		const { itemHeight } = metrics;
		const scrollTop = container.scrollTop;
		const clientHeight = container.clientHeight;

		const nextLong = isLatestMessageLong({
			scrollTop,
			latestItemStart: itemStart,
		});
		const nextVisible = computeJumpToTopVisible({
			scrollTop,
			clientHeight,
			latestItemStart: itemStart,
			latestItemHeight: itemHeight,
			isAtConversationBottom: isAtBottomRef.current,
		});

		if (nextLong !== jumpToTopLongRef.current) {
			jumpToTopLongRef.current = nextLong;
			setJumpToTopLong(nextLong);
		}
		if (nextVisible !== jumpToTopVisibleRef.current) {
			jumpToTopVisibleRef.current = nextVisible;
			setJumpToTopVisible(nextVisible);
		}
	}, [displayItems]);

	/**
	 * Instant scroll of the scroller to the top of the latest item. Assigning
	 * scrollTop avoids Electron's no-op smooth scroll on this virtualized
	 * overflow container (same approach as JumpToTopButton).
	 */
	const jumpToLatestTop = useCallback(() => {
		const container = containerRef.current;
		if (!container) return;
		const inner = container.querySelector<HTMLElement>(
			".agent-client-virtual-list-inner",
		);
		const items = inner?.querySelectorAll<HTMLElement>(
			".agent-client-virtual-item",
		);
		const lastItem = items?.[items.length - 1];
		if (lastItem) {
			const delta =
				lastItem.getBoundingClientRect().top -
				container.getBoundingClientRect().top;
			container.scrollTop = container.scrollTop + delta;
		}
	}, []);

	// Reset scroll state and drop the per-message size cache when messages are
	// cleared (new chat / restore / fork / restart all funnel through an empty
	// array first). Prevents stale msgId→height entries from accumulating
	// across sessions in this long-lived view. (#321)
	useEffect(() => {
		if (displayItems.length === 0) {
			setIsAtBottom(true);
			isAtBottomRef.current = true;
			lastAnchoredUserKeyRef.current = null;
			lastJumpedLatestKeyRef.current = null;
			pendingLatestJumpRef.current = false;
			prevDisplayLengthRef.current = 0;
			sizeCacheRef.current.clear();
		}
	}, [displayItems.length]);

	// Track when user just sent a message (for smooth scroll / top-anchoring)
	const scrollSmoothRef = useRef(false);
	useEffect(() => {
		if (isSending && !prevIsSendingRef.current) {
			// User just sent a message — next scroll should be smooth
			scrollSmoothRef.current = true;
			pendingLatestJumpRef.current = true;
		}
		prevIsSendingRef.current = isSending;
	}, [isSending]);

	const turnEntriesRef = useRef(turnEntries);
	turnEntriesRef.current = turnEntries;
	const getTurnItemStartRef = useRef(getTurnItemStart);
	getTurnItemStartRef.current = getTurnItemStart;

	const updateActiveTurn = useCallback(() => {
		const container = containerRef.current;
		if (!container) return;
		const nextActive = findActiveTurnIndex(
			turnEntriesRef.current,
			container.scrollTop,
			getTurnItemStartRef.current,
		);
		if (nextActive !== activeTurnIndexRef.current) {
			activeTurnIndexRef.current = nextActive;
			setActiveTurnIndex(nextActive);
		}
	}, []);

	const scrollIndexToTop = useCallback(
		(
			displayIndex: number,
			opts?: { updateTurn?: boolean; topInsetPx?: number },
		) => {
			const container = containerRef.current;
			if (!container) return;
			const topInset = opts?.topInsetPx ?? STREAM_DOWNWARDS_TOP_INSET_PX;
			virtualizer.scrollToIndex(displayIndex, { align: "start" });
			window.requestAnimationFrame(() => {
				virtualizer.scrollToIndex(displayIndex, { align: "start" });
				const target = container.querySelector<HTMLElement>(
					`[data-index="${displayIndex}"]`,
				);
				if (target) {
					const targetRect = target.getBoundingClientRect();
					const containerRect = container.getBoundingClientRect();
					if (targetRect.height > 0) {
						container.scrollTop = Math.max(
							0,
							container.scrollTop +
								(targetRect.top -
									containerRect.top -
									topInset),
						);
					}
				}
				checkIfAtBottom();
				if (opts?.updateTurn) {
					updateActiveTurn();
				}
			});
		},
		[virtualizer, checkIfAtBottom, updateActiveTurn],
	);

	// Auto-scroll on send or streaming updates
	useEffect(() => {
		if (displayItems.length === 0) return;

		if (
			prevDisplayLengthRef.current === 0 &&
			!isSending &&
			!pendingLatestJumpRef.current
		) {
			lastJumpedLatestKeyRef.current =
				displayItems[displayItems.length - 1]?.key ?? null;
		}
		prevDisplayLengthRef.current = displayItems.length;

		if (streamDownwardsRef.current) {
			const container = containerRef.current;
			const isVisible = Boolean(container && container.clientHeight > 0);
			const userIdx = findLastUserDisplayIndex(displayItems);
			const lastIdx = displayItems.length - 1;
			const lastKey = lastIdx >= 0 ? displayItems[lastIdx]?.key : null;

			if (
				lastIdx > userIdx &&
				lastKey &&
				(pendingLatestJumpRef.current || isSending) &&
				lastKey !== lastJumpedLatestKeyRef.current
			) {
				if (isVisible) {
					scrollSmoothRef.current = false;
					lastJumpedLatestKeyRef.current = lastKey;
					pendingLatestJumpRef.current = false;
					scrollIndexToTop(lastIdx, {
						updateTurn: true,
						topInsetPx: 0,
					});
					return;
				}
				pendingLatestJumpRef.current = true;
			}

			if (scrollSmoothRef.current) {
				const userKey =
					userIdx >= 0 ? displayItems[userIdx]?.key : null;
				if (
					userIdx >= 0 &&
					userKey &&
					userKey !== lastAnchoredUserKeyRef.current
				) {
					if (isVisible) {
						scrollSmoothRef.current = false;
						lastAnchoredUserKeyRef.current = userKey;
						scrollIndexToTop(userIdx, { updateTurn: true });
					} else if (!isSending) {
						scrollSmoothRef.current = false;
					}
				} else if (!isSending) {
					scrollSmoothRef.current = false;
				}
			}
			return;
		}

		if (scrollSmoothRef.current) {
			// User sent a message — smooth scroll regardless of isAtBottom
			scrollSmoothRef.current = false;
			window.requestAnimationFrame(() => {
				virtualizer.scrollToIndex(displayItems.length - 1, {
					align: "end",
					behavior: "smooth",
				});
			});
			return;
		}

		if (isAtBottomRef.current) {
			// Use requestAnimationFrame to ensure virtualizer has measured
			window.requestAnimationFrame(() => {
				virtualizer.scrollToIndex(displayItems.length - 1, {
					align: "end",
				});
			});
		}
	}, [displayItems, isSending, virtualizer, scrollIndexToTop]);

	const jumpToTurn = useCallback(
		(displayIndex: number) => {
			scrollIndexToTop(displayIndex, { updateTurn: true });
		},
		[scrollIndexToTop],
	);

	// Latest scroll handler without re-registering the listener on each
	// isSending/streaming change (sidebar registerDomEvent has no per-effect
	// cleanup, so re-running the effect would stack listeners).
	const updateJumpToTopRef = useRef(updateJumpToTop);
	updateJumpToTopRef.current = updateJumpToTop;
	const updateActiveTurnRef = useRef(updateActiveTurn);
	updateActiveTurnRef.current = updateActiveTurn;
	const displayItemsRef = useRef(displayItems);
	displayItemsRef.current = displayItems;
	const scrollIndexToTopRef = useRef(scrollIndexToTop);
	scrollIndexToTopRef.current = scrollIndexToTop;

	// Set up scroll event listener and viewport height tracking
	useEffect(() => {
		const container = containerRef.current;
		if (!container) return;

		const syncViewportHeight = () => {
			const prevHeight = viewportHeightRef.current;
			const nextHeight = container.clientHeight;
			if (nextHeight !== prevHeight) {
				viewportHeightRef.current = nextHeight;
				setViewportHeight(nextHeight);
				if (
					prevHeight === 0 &&
					nextHeight > 0 &&
					streamDownwardsRef.current &&
					pendingLatestJumpRef.current
				) {
					const items = displayItemsRef.current;
					const lastIdx = items.length - 1;
					const lastKey = lastIdx >= 0 ? items[lastIdx]?.key : null;
					if (
						lastIdx >= 0 &&
						lastKey &&
						lastKey !== lastJumpedLatestKeyRef.current
					) {
						lastJumpedLatestKeyRef.current = lastKey;
						pendingLatestJumpRef.current = false;
						window.requestAnimationFrame(() => {
							scrollIndexToTopRef.current(lastIdx, {
								updateTurn: true,
								topInsetPx: 0,
							});
						});
					}
				}
			}
		};

		const handleScroll = () => {
			syncViewportHeight();
			checkIfAtBottom();
			updateJumpToTopRef.current();
			updateActiveTurnRef.current();
			setSelectionPill(null);
		};

		view.registerDomEvent(container, "scroll", handleScroll);

		let resizeObserver: ResizeObserver | null = null;
		if (typeof ResizeObserver !== "undefined") {
			resizeObserver = new ResizeObserver(() => {
				syncViewportHeight();
				checkIfAtBottom();
			});
			resizeObserver.observe(container);
		}

		// Initial check
		syncViewportHeight();
		checkIfAtBottom();
		updateJumpToTopRef.current();
		updateActiveTurnRef.current();

		return () => {
			resizeObserver?.disconnect();
		};
	}, [view, checkIfAtBottom]);

	// Re-evaluate jump-to-top, active turn, and bottom state when items update
	useEffect(() => {
		updateJumpToTop();
		updateActiveTurn();
		checkIfAtBottom();
	}, [isSending, displayItems, turnEntries, updateJumpToTop, updateActiveTurn, checkIfAtBottom]);

	const updateSelectionPillFromBrowser = useCallback(() => {
		if (!onAddSelectionContext) return;
		const container = containerRef.current;
		const shell = shellRef.current;
		if (!container || !shell) return;
		const doc = container.ownerDocument ?? document;
		const selection = doc.getSelection();
		const snippet = extractSelectionSnippet(selection, container);
		if (!snippet || !selection || selection.rangeCount === 0) {
			setSelectionPill(null);
			return;
		}
		const endRect = getSelectionEndRect(selection.getRangeAt(0));
		const shellRect = shell.getBoundingClientRect();
		const { left, top } = computeSelectionPillPosition(
			endRect,
			shellRect,
		);
		setSelectionPill({ snippet, left, top, endRect });
	}, [onAddSelectionContext]);

	useEffect(() => {
		if (!onAddSelectionContext) return;
		const container = containerRef.current;
		if (!container) return;
		const doc = container.ownerDocument ?? document;
		const onDocMouseUp = () => {
			if (!pointerDownInsideRef.current) return;
			pointerDownInsideRef.current = false;
			updateSelectionPillFromBrowser();
		};
		doc.addEventListener("mouseup", onDocMouseUp);
		return () => {
			doc.removeEventListener("mouseup", onDocMouseUp);
		};
	}, [onAddSelectionContext, updateSelectionPillFromBrowser, displayItems.length]);

	const handleMessagesContextMenu = useCallback(
		(e: React.MouseEvent<HTMLDivElement>) => {
			if (!onAddSelectionContext) return;
			const container = containerRef.current;
			const doc = container?.ownerDocument ?? document;
			const selection = doc.getSelection();
			const snippet = extractSelectionSnippet(selection, container);
			if (!snippet) return;
			e.preventDefault();
			const menu = new Menu();
			menu.addItem((item) => {
				item.setTitle("Add selection to response context")
					.setIcon("quote-glyph")
					.onClick(() => {
						onAddSelectionContext(snippet);
						selection?.removeAllRanges();
						setSelectionPill(null);
					});
			});
			menu.showAtMouseEvent(e.nativeEvent);
		},
		[onAddSelectionContext],
	);

	useLayoutEffect(() => {
		if (!selectionPill || !pillRef.current || !shellRef.current) return;
		const pillEl = pillRef.current;
		const shellRect = shellRef.current.getBoundingClientRect();
		const pillWidth = pillEl.offsetWidth;
		const pillHeight = pillEl.offsetHeight;
		const { left, top } =
			pillWidth > 0 && pillHeight > 0
				? computeSelectionPillPosition(
						selectionPill.endRect,
						shellRect,
						{ width: pillWidth, height: pillHeight },
					)
				: { left: selectionPill.left, top: selectionPill.top };
		pillEl.style.setProperty("--ac-selection-pill-left", `${left}px`);
		pillEl.style.setProperty("--ac-selection-pill-top", `${top}px`);
	}, [selectionPill]);

	useEffect(() => {
		if (!selectionPill) return;
		const container = containerRef.current;
		const doc = container?.ownerDocument ?? document;

		const onMouseDown = (event: MouseEvent) => {
			const target = event.target as Node | null;
			if (target && pillRef.current?.contains(target)) return;
			setSelectionPill(null);
		};
		const onKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				setSelectionPill(null);
			}
		};
		const onSelectionChange = () => {
			if (
				!isSelectionInsideMessageList(
					doc.getSelection(),
					containerRef.current,
				)
			) {
				setSelectionPill(null);
			}
		};

		doc.addEventListener("mousedown", onMouseDown);
		doc.addEventListener("keydown", onKeyDown);
		doc.addEventListener("selectionchange", onSelectionChange);
		return () => {
			doc.removeEventListener("mousedown", onMouseDown);
			doc.removeEventListener("keydown", onKeyDown);
			doc.removeEventListener("selectionchange", onSelectionChange);
		};
	}, [selectionPill]);

	const streamToggleIconRef = useCallback(
		(el: HTMLButtonElement | null) => {
			if (el) setIcon(el, "arrow-down-from-line");
		},
		[],
	);

	const streamToggleLabel = streamResponsesDownwards
		? "Stream downwards: ON (click to follow bottom)"
		: "Stream downwards: OFF (click to anchor prompts at top)";

	// ============================================================
	// Render
	// ============================================================

	// Empty state
	if (displayItems.length === 0) {
		return (
			<div className="agent-client-messages-shell">
				<div
					ref={containerRef}
					className="agent-client-chat-view-messages agent-client-chat-view-messages-empty"
				>
					<div className="agent-client-chat-empty-state">
						{isRestoringSession
							? "Restoring session..."
							: showConnecting
								? formatHarnessConnectingEmptyState({
										agentId,
										agentLabel,
										elapsedMs: bootElapsedMs,
									})
								: `Start a conversation with ${agentLabel}...`}
					</div>
				</div>
				{onToggleStreamResponsesDownwards && (
					<div className="agent-client-scroll-controls">
						<button
							type="button"
							ref={streamToggleIconRef}
							className={`agent-client-stream-mode-toggle${streamResponsesDownwards ? " is-active" : ""}`}
							aria-pressed={streamResponsesDownwards}
							aria-label={streamToggleLabel}
							title={streamToggleLabel}
							onClick={onToggleStreamResponsesDownwards}
						/>
					</div>
				)}
			</div>
		);
	}

	const virtualItems = virtualizer.getVirtualItems();

	return (
		<div ref={shellRef} className="agent-client-messages-shell">
			<div
				ref={setScrollContainerRef}
				className="agent-client-chat-view-messages"
				onMouseDown={() => {
					pointerDownInsideRef.current = true;
				}}
				onMouseUp={() => {
					pointerDownInsideRef.current = false;
					updateSelectionPillFromBrowser();
				}}
				onKeyUp={updateSelectionPillFromBrowser}
				onContextMenu={handleMessagesContextMenu}
			>
				{/* Virtualized message list */}
				<div
					className="agent-client-virtual-list-inner"
					style={{
						height: virtualizer.getTotalSize(),
						position: "relative",
					}}
				>
					{virtualItems.map((virtualItem) => {
						const displayItem = displayItems[virtualItem.index];
						const isNewTurn =
							displayItem.type === "message" &&
							displayItem.message.role === "user" &&
							firstUserKey !== null &&
							displayItem.key !== firstUserKey;
						const turnSeparatorLabel = isNewTurn
							? formatTurnSeparatorLabel(
									displayItem.message.timestamp,
									findPreviousTurnDurationMs(
										messages,
										displayItem.message.id,
									),
								)
							: "";
						return (
							<div
								key={displayItem.key}
								ref={virtualizer.measureElement}
								data-index={virtualItem.index}
								data-msg-id={displayItem.key}
								className="agent-client-virtual-item"
								style={{
									position: "absolute",
									top: 0,
									left: 0,
									width: "100%",
									transform: `translateY(${virtualItem.start}px)`,
								}}
							>
								{isNewTurn && (
									<div
										className="agent-client-turn-separator"
										role="separator"
										aria-label="New turn"
									>
										{turnSeparatorLabel && (
											<span className="agent-client-turn-separator-label">
												{turnSeparatorLabel}
											</span>
										)}
									</div>
								)}
								{displayItem.type === "turn" ? (
									<TurnTraceRenderer
										segment={displayItem.segment}
										messages={messages}
										plugin={plugin}
										terminalClient={terminalClient}
										sessionId={sessionId}
										traceVerbosity={traceVerbosity}
										toolCallFailureAnalysis={
											toolCallFailureAnalysis
										}
										showLinkedNotesOnAssistantMessages={
											showLinkedNotesOnAssistantMessages
										}
										onApprovePermission={
											onApprovePermission
										}
										onRespondElicitation={
											onRespondElicitation
										}
										onFork={onForkFromMessage}
										onQuickReply={onQuickReply}
										isSending={isSending}
										isActiveTurn={
											isSending &&
											virtualItem.index ===
												displayItems.length - 1
										}
										streamingMessageId={
											isSending
												? (messages[messages.length - 1]
														?.id ?? null)
												: null
										}
									/>
								) : (
									<MessageBubble
										message={displayItem.message}
										plugin={plugin}
										terminalClient={terminalClient}
										sessionId={sessionId}
										traceVerbosity={traceVerbosity}
										toolCallFailureAnalysis={
											toolCallFailureAnalysis
										}
										showLinkedNotesOnAssistantMessages={
											showLinkedNotesOnAssistantMessages
										}
										onApprovePermission={
											onApprovePermission
										}
										onRespondElicitation={
											onRespondElicitation
										}
										onFork={onForkFromMessage}
										onQuickReply={onQuickReply}
										isSending={isSending}
										forkDisabled={
											isSending &&
											displayItem.message.id ===
												messages[messages.length - 1]
													?.id
										}
									/>
								)}
							</div>
						);
					})}
				</div>

				{/* Loading indicator — outside virtualizer */}
				<div
					className={`agent-client-loading-indicator ${!isSending ? "agent-client-hidden" : ""}`}
				>
					<div className="agent-client-loading-dots">
						<div className="agent-client-loading-dot"></div>
						<div className="agent-client-loading-dot"></div>
						<div className="agent-client-loading-dot"></div>
						<div className="agent-client-loading-dot"></div>
						<div className="agent-client-loading-dot"></div>
						<div className="agent-client-loading-dot"></div>
						<div className="agent-client-loading-dot"></div>
						<div className="agent-client-loading-dot"></div>
						<div className="agent-client-loading-dot"></div>
					</div>
					{(hasActivePermission || hasActiveElicitation) && (
						<span className="agent-client-loading-status">
							{hasActiveElicitation
								? "Waiting for answer..."
								: "Waiting for permission..."}
						</span>
					)}
				</div>

				{/* Dynamic bottom spacer when stream-downwards mode anchors prompts at top */}
				<div
					className="agent-client-stream-spacer"
					style={{ height: spacerHeight }}
					aria-hidden="true"
				/>
			</div>

			{/* Floating selection context pill */}
			{selectionPill && onAddSelectionContext && (
				<button
					ref={pillRef}
					type="button"
					className="agent-client-selection-pill"
					aria-label="Add selection to response context"
					onMouseDown={(e) => e.preventDefault()}
					onClick={() => {
						const doc =
							containerRef.current?.ownerDocument ?? document;
						const selection = doc.getSelection();
						const liveSnippet =
							extractSelectionSnippet(
								selection,
								containerRef.current,
							) ?? selectionPill.snippet;
						onAddSelectionContext(liveSnippet);
						selection?.removeAllRanges();
						setSelectionPill(null);
					}}
				>
					<span
						className="agent-client-selection-pill-icon"
						ref={(el) => {
							if (el) setIcon(el, "quote");
						}}
					/>
					<span className="agent-client-selection-pill-label">
						Add to context
					</span>
				</button>
			)}

			{/* Scrollbar turn navigator rail (Antigravity-style) */}
			<TurnNavRail
				entries={turnEntries}
				activeTurnIndex={activeTurnIndex}
				onJumpToTurn={jumpToTurn}
			/>

			{/* Jump to top — top-center chip over the message viewport (Cursor-style).
			    Opacity-gated; no layout band. Same scroll threshold as before. */}
			{jumpToTopLong && (
				<button
					type="button"
					className={`agent-client-scroll-to-top${jumpToTopVisible ? " agent-client-scroll-to-top-visible" : ""}`}
					aria-label="Jump to top of latest message"
					title="Jump to top of latest message"
					aria-hidden={jumpToTopVisible ? undefined : true}
					tabIndex={jumpToTopVisible ? 0 : -1}
					onClick={jumpToLatestTop}
				>
					<span
						className="agent-client-scroll-to-top-icon"
						ref={(el) => {
							if (el) setIcon(el, "arrow-up-to-line");
						}}
					/>
					<span className="agent-client-scroll-to-top-label">
						Jump to top
					</span>
				</button>
			)}

			{/* Bottom-right scroll controls (stream downwards toggle + scroll to bottom) */}
			{(onToggleStreamResponsesDownwards || !isAtBottom) && (
				<div className="agent-client-scroll-controls">
					{onToggleStreamResponsesDownwards && (
						<button
							type="button"
							ref={streamToggleIconRef}
							className={`agent-client-stream-mode-toggle${streamResponsesDownwards ? " is-active" : ""}`}
							aria-pressed={streamResponsesDownwards}
							aria-label={streamToggleLabel}
							title={streamToggleLabel}
							onClick={onToggleStreamResponsesDownwards}
						/>
					)}
					{!isAtBottom && (
						<button
							type="button"
							className="agent-client-scroll-to-bottom"
							aria-label="Scroll to bottom"
							title="Scroll to bottom"
							onClick={() => {
								virtualizer.scrollToIndex(
									displayItems.length - 1,
									{
										align: "end",
										behavior: "smooth",
									},
								);
							}}
							ref={(el) => {
								if (el) setIcon(el, "chevron-down");
							}}
						/>
					)}
				</div>
			)}
		</div>
	);
}
