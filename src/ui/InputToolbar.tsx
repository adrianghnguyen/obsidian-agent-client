import * as React from "react";
const { useRef, useEffect, useCallback, useMemo } = React;
import { setIcon, Menu } from "obsidian";

import {
	flattenConfigSelectOptions,
	type SessionModeState,
	type SessionUsage,
	type SessionConfigOption,
	type SessionConfigSelectGroup,
} from "../types/session";
import {
	findModeConfigOption,
	getSessionModePillClass,
} from "../services/session-modes";
import {
	TRACE_VERBOSITY_DESCRIPTIONS,
	TRACE_VERBOSITY_LABELS,
	TRACE_VERBOSITY_LEVELS,
	TRACE_VERBOSITY_SUMMARY,
	shouldShowVerbosityControl,
	type TraceVerbosity,
} from "../services/trace-verbosity";
import { shouldSearchModelList } from "../utils/model-select-search";
import { SearchableModelDropdown } from "./SearchableModelDropdown";

// ============================================================================
// ToolbarDropdown — themed dropdown using Obsidian's Menu
// ============================================================================

interface ToolbarDropdownItem {
	value: string;
	label: string;
	description?: string;
	groupName?: string;
}

function buildMenuItemTitle(
	label: string,
	description?: string,
): string | DocumentFragment {
	if (!description) return label;

	const fragment = document.createDocumentFragment();
	const content = createDiv({ cls: "agent-client-menu-item-content" });
	content.createSpan({ cls: "agent-client-menu-item-label", text: label });
	content.createSpan({
		cls: "agent-client-menu-item-desc",
		text: description,
	});
	fragment.appendChild(content);
	return fragment;
}

interface ToolbarDropdownProps {
	label: string;
	title: string;
	items: ToolbarDropdownItem[];
	currentValue: string | undefined;
	onChange: (value: string) => void;
	className?: string;
	modePill?: boolean;
}

/**
 * Themed dropdown trigger. Uses Obsidian's Menu instead of a native <select>
 * so the open state respects Obsidian theme tokens, supports keyboard nav,
 * and can be positioned above the trigger to avoid covering the input.
 */
function ToolbarDropdown({
	label,
	title,
	items,
	currentValue,
	onChange,
	className,
	modePill,
}: ToolbarDropdownProps) {
	const buttonRef = useRef<HTMLButtonElement>(null);
	const chevronRef = useRef<HTMLSpanElement>(null);

	useEffect(() => {
		if (chevronRef.current) {
			setIcon(chevronRef.current, "chevron-down");
		}
	}, []);

	const handleClick = useCallback(
		(e: React.MouseEvent<HTMLButtonElement>) => {
			e.preventDefault();
			e.stopPropagation();

			const menu = new Menu();

			menu.addItem((menuItem) => {
				menuItem.setTitle(title).setIsLabel(true);
			});

			let lastGroupName: string | undefined;
			for (const item of items) {
				if (
					item.groupName &&
					item.groupName !== lastGroupName &&
					lastGroupName !== undefined
				) {
					menu.addSeparator();
				}
				lastGroupName = item.groupName;

				menu.addItem((menuItem) => {
					menuItem
						.setTitle(
							buildMenuItemTitle(item.label, item.description),
						)
						.setChecked(item.value === currentValue)
						.onClick(() => {
							onChange(item.value);
						});
					if (modePill) {
						const pillClass = getSessionModePillClass(item.value);
						if (pillClass) {
							menuItem.dom.classList.add(pillClass);
						}
					}
				});
			}

			menu.showAtMouseEvent(e.nativeEvent);
			buttonRef.current?.blur();
		},
		[items, currentValue, onChange, title, modePill],
	);

	const modePillClass =
		modePill && currentValue
			? getSessionModePillClass(currentValue)
			: undefined;
	const wrapperClass = [
		"agent-client-toolbar-dropdown",
		className,
		modePillClass,
	]
		.filter(Boolean)
		.join(" ");

	return (
		<button
			ref={buttonRef}
			type="button"
			className={wrapperClass}
			title={title}
			onClick={handleClick}
		>
			<span className="agent-client-toolbar-dropdown-label-area">
				<span className="agent-client-toolbar-dropdown-label">
					{label}
				</span>
			</span>
			<span
				ref={chevronRef}
				className="agent-client-toolbar-dropdown-chevron"
				aria-hidden="true"
			/>
		</button>
	);
}

// ============================================================================
// Utility Functions
// ============================================================================

/** Format token count for display (e.g., 21367 → "21.4K", 200000 → "200K") */
function formatTokenCount(tokens: number): string {
	if (tokens < 1000) return String(tokens);
	const k = tokens / 1000;
	return k >= 100 ? `${Math.round(k)}K` : `${k.toFixed(1)}K`;
}

/** Get CSS class for usage percentage color thresholds */
function getUsageColorClass(percentage: number): string {
	if (percentage >= 90) return "agent-client-usage-danger";
	if (percentage >= 80) return "agent-client-usage-warning";
	if (percentage >= 70) return "agent-client-usage-caution";
	return "agent-client-usage-normal";
}

// ============================================================================
// ToolbarPinButton — pin/unpin current model & effort as harness default
// ============================================================================

interface ToolbarPinButtonProps {
	isPinned: boolean;
	hasOtherPinned: boolean;
	onClick: () => void;
}

function ToolbarPinButton({
	isPinned,
	hasOtherPinned,
	onClick,
}: ToolbarPinButtonProps) {
	const iconRef = useRef<HTMLSpanElement>(null);

	useEffect(() => {
		if (iconRef.current) {
			setIcon(iconRef.current, "pin");
		}
	}, []);

	const label = isPinned
		? "Default model & effort pinned — click to unpin"
		: hasOtherPinned
			? "Different model & effort pinned for new chats — click to replace"
			: "Pin current model & effort as default";

	const stateClass = isPinned
		? " is-pinned"
		: hasOtherPinned
			? " is-diverged"
			: "";

	return (
		<button
			type="button"
			className={`agent-client-toolbar-pin-button${stateClass}`}
			onClick={onClick}
			title={label}
			aria-label={label}
			aria-pressed={isPinned}
		>
			<span
				ref={iconRef}
				className="agent-client-toolbar-pin-icon"
				aria-hidden="true"
			/>
		</button>
	);
}

// ============================================================================
// InputToolbar
// ============================================================================

export interface InputToolbarProps {
	isSending: boolean;
	isSendDisabled: boolean;
	hasContent: boolean;
	/** Send will enqueue until the harness is ready / idle */
	queuesOnSend: boolean;
	onSend: () => void;
	onStop: () => void;
	modes?: SessionModeState;
	onModeChange?: (modeId: string) => void;
	configOptions?: SessionConfigOption[];
	onConfigOptionChange?: (configId: string, value: string) => void;
	canPinDefault?: boolean;
	isDefaultPinned?: boolean;
	hasOtherPinnedDefault?: boolean;
	onTogglePinDefault?: () => void;
	traceVerbosity: TraceVerbosity;
	onTraceVerbosityChange: (value: TraceVerbosity) => void;
	usage?: SessionUsage;
}

export function InputToolbar({
	isSending,
	isSendDisabled,
	hasContent,
	queuesOnSend,
	onSend,
	onStop,
	modes,
	onModeChange,
	configOptions,
	onConfigOptionChange,
	canPinDefault = false,
	isDefaultPinned = false,
	hasOtherPinnedDefault = false,
	onTogglePinDefault,
	traceVerbosity,
	onTraceVerbosityChange,
	usage,
}: InputToolbarProps) {
	const sendButtonRef = useRef<HTMLButtonElement>(null);
	const stopButtonRef = useRef<HTMLButtonElement>(null);

	const updateSendIconColor = useCallback(
		(svg: SVGElement) => {
			svg.classList.remove(
				"agent-client-icon-sending",
				"agent-client-icon-active",
				"agent-client-icon-inactive",
				"agent-client-icon-queue",
			);
			if (hasContent && queuesOnSend) {
				svg.classList.add("agent-client-icon-queue");
			} else {
				svg.classList.add(
					hasContent
						? "agent-client-icon-active"
						: "agent-client-icon-inactive",
				);
			}
		},
		[hasContent, queuesOnSend],
	);

	useEffect(() => {
		if (sendButtonRef.current) {
			setIcon(
				sendButtonRef.current,
				queuesOnSend ? "list-plus" : "send-horizontal",
			);
			const svg = sendButtonRef.current.querySelector("svg");
			if (svg) {
				updateSendIconColor(svg);
			}
		}
	}, [updateSendIconColor, isSendDisabled, queuesOnSend, hasContent]);

	useEffect(() => {
		if (stopButtonRef.current) {
			setIcon(stopButtonRef.current, "square");
			const svg = stopButtonRef.current.querySelector("svg");
			if (svg) {
				svg.classList.add("agent-client-icon-sending");
			}
		}
	}, [isSending]);

	// ----- Build dropdown item lists (memoized) -----

	const modeItems = useMemo<ToolbarDropdownItem[]>(() => {
		if (!modes?.availableModes) return [];
		return modes.availableModes.map((m) => ({
			value: m.id,
			label: m.name,
		}));
	}, [modes]);

	const currentModeLabel = useMemo(() => {
		const id = modes?.currentModeId;
		return modes?.availableModes?.find((m) => m.id === id)?.name ?? "Mode";
	}, [modes]);

	// ----- Render -----

	return (
		<div className="agent-client-chat-input-actions">
			{/* Context Usage Indicator (left-aligned via margin-right: auto) */}
			{usage && (
				<span
					className={`agent-client-usage-indicator ${getUsageColorClass(Math.round((usage.used / usage.size) * 100))}`}
					aria-label={
						usage.cost
							? `${formatTokenCount(usage.used)} / ${formatTokenCount(usage.size)} tokens\n$${usage.cost.amount.toFixed(2)}`
							: `${formatTokenCount(usage.used)} / ${formatTokenCount(usage.size)} tokens`
					}
				>
					{Math.round((usage.used / usage.size) * 100)}%
				</span>
			)}

			{/* Config Options (supersedes legacy mode/model selectors) */}
			{configOptions && configOptions.length > 0 ? (
				configOptions.map((option) => {
					// boolean options (ACP 0.28+) are carried as data but
					// not yet rendered; only select options get a dropdown.
					if (option.type !== "select") return null;
					const flatOptions = flattenConfigSelectOptions(
						option.options,
					);
					if (flatOptions.length <= 1) return null;

					const isGrouped =
						option.options.length > 0 &&
						"group" in option.options[0];

					let items: ToolbarDropdownItem[];
					if (isGrouped) {
						items = [];
						for (const group of option.options as SessionConfigSelectGroup[]) {
							for (const opt of group.options) {
								items.push({
									value: opt.value,
									label: `${group.name} / ${opt.name}`,
									groupName: group.name,
								});
							}
						}
					} else {
						items = flatOptions.map((opt) => ({
							value: opt.value,
							label: opt.name,
						}));
					}

					const currentItem = items.find(
						(it) => it.value === option.currentValue,
					);
					const label = currentItem?.label ?? option.name;
					const title = option.description ?? option.name;
					const isModeOption =
						option.category === "mode" ||
						findModeConfigOption([option]) !== undefined;
					const isModelOption = option.category === "model";
					const selectorClass = option.category
						? `agent-client-config-selector-${option.category}`
						: undefined;
					const dropdownProps = {
						key: option.id,
						label,
						title,
						items,
						currentValue: option.currentValue,
						onChange: (value: string) => {
							onConfigOptionChange?.(option.id, value);
						},
						className: selectorClass,
					};

					if (shouldSearchModelList(isModelOption, items.length)) {
						return <SearchableModelDropdown {...dropdownProps} />;
					}

					return (
						<ToolbarDropdown
							{...dropdownProps}
							modePill={isModeOption}
						/>
					);
				})
			) : (
				<>
					{modes &&
						modes.availableModes.length > 1 &&
						onModeChange && (
							<ToolbarDropdown
								label={currentModeLabel}
								title={
									modes.availableModes.find(
										(m) => m.id === modes.currentModeId,
									)?.description ?? "Select mode"
								}
								items={modeItems}
								currentValue={modes.currentModeId ?? undefined}
								onChange={onModeChange}
								modePill
							/>
						)}
				</>
			)}

			{canPinDefault && onTogglePinDefault && (
				<ToolbarPinButton
					isPinned={isDefaultPinned}
					hasOtherPinned={hasOtherPinnedDefault}
					onClick={onTogglePinDefault}
				/>
			)}

			{shouldShowVerbosityControl(configOptions) && (
				<ToolbarDropdown
					label={TRACE_VERBOSITY_LABELS[traceVerbosity]}
					title={TRACE_VERBOSITY_SUMMARY}
					items={TRACE_VERBOSITY_LEVELS.map((level) => ({
						value: level,
						label: TRACE_VERBOSITY_LABELS[level],
						description: TRACE_VERBOSITY_DESCRIPTIONS[level],
					}))}
					currentValue={traceVerbosity}
					onChange={(value) => {
						onTraceVerbosityChange(value as TraceVerbosity);
					}}
					className="agent-client-config-selector-verbosity"
				/>
			)}

			<div className="agent-client-chat-send-controls">
				{isSending && (
					<button
						ref={stopButtonRef}
						type="button"
						onClick={onStop}
						className="agent-client-chat-send-button sending"
						title="Stop generation"
						aria-label="Stop generation"
					></button>
				)}
				{(hasContent || !isSending) && (
					<button
						ref={sendButtonRef}
						type="button"
						onClick={onSend}
						disabled={isSendDisabled}
						className={`agent-client-chat-send-button ${isSendDisabled ? "agent-client-disabled" : ""} ${queuesOnSend && hasContent ? "agent-client-queue-send" : ""}`}
						title={
							queuesOnSend
								? isSending
									? "Queue message"
									: "Queue until connected"
								: "Send message"
						}
						aria-label={
							queuesOnSend
								? isSending
									? "Queue message"
									: "Queue until connected"
								: "Send message"
						}
					></button>
				)}
			</div>
		</div>
	);
}
