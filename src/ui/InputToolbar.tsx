import * as React from "react";
const { useRef, useEffect, useCallback, useMemo, useState } = React;
import { setIcon, Menu, Platform } from "obsidian";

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
import {
	getPinnedValueForOption,
	isEffortConfigOption,
	isModelConfigOption,
	type PinnedModelDefault,
} from "../services/pinned-model-defaults";
import {
	appendHotkeyHint,
	formatCommandHotkey,
	formatModeHotkeyHint,
	SELECT_MODEL_EFFORT_COMMAND_ID,
} from "../utils/hotkey-display";
import type { HotkeyManagerLike } from "../voice-input/voice-hotkey";
import { shouldSearchModelList } from "../utils/model-select-search";
import {
	SearchableModelDropdown,
	type ModelPickerHandle,
} from "./SearchableModelDropdown";

// ============================================================================
// ToolbarDropdown — themed dropdown using Obsidian's Menu
// ============================================================================

interface ToolbarDropdownItem {
	value: string;
	label: string;
	description?: string;
	groupName?: string;
	hint?: string;
	noSecondaryStep?: boolean;
}

const ORCHESTRATOR_MODEL_PATTERN = /^gemini-pro-orchestrator(-|$)/i;
const MANAGED_EFFORT_HINT = "Managed";
const MANAGED_EFFORT_DESCRIPTION =
	"Effort is managed automatically (defaults to High). Selecting skips Thinking Level. Configure in agy with /model.";

function enrichModelItem(item: ToolbarDropdownItem): ToolbarDropdownItem {
	if (ORCHESTRATOR_MODEL_PATTERN.test(item.value)) {
		return {
			...item,
			hint: MANAGED_EFFORT_HINT,
			description: item.description ?? MANAGED_EFFORT_DESCRIPTION,
			noSecondaryStep: true,
		};
	}
	return item;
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
	getHotkeyHint?: () => string | undefined;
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
	getHotkeyHint,
}: ToolbarDropdownProps) {
	const buttonRef = useRef<HTMLButtonElement>(null);
	const chevronRef = useRef<HTMLSpanElement>(null);
	const [hotkeyHint, setHotkeyHint] = useState<string | undefined>(() =>
		getHotkeyHint?.(),
	);

	useEffect(() => {
		setHotkeyHint(getHotkeyHint?.());
	}, [getHotkeyHint]);

	const refreshHotkeyHint = useCallback(() => {
		const nextHint = getHotkeyHint?.();
		setHotkeyHint(nextHint);
		const nextDisplayTitle = appendHotkeyHint(title, nextHint);
		buttonRef.current?.setAttribute("aria-label", nextDisplayTitle);
		buttonRef.current?.setAttribute("title", nextDisplayTitle);
	}, [getHotkeyHint, title]);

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

	const displayTitle = appendHotkeyHint(title, hotkeyHint);

	return (
		<button
			ref={buttonRef}
			type="button"
			className={wrapperClass}
			title={displayTitle}
			aria-label={displayTitle}
			data-tooltip-position="top"
			onMouseEnter={refreshHotkeyHint}
			onFocus={refreshHotkeyHint}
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

function buildSelectDropdownData(option: SessionConfigOption): {
	items: ToolbarDropdownItem[];
	label: string;
	title: string;
	triggerTitle?: string;
} | null {
	if (option.type !== "select") return null;
	const flatOptions = flattenConfigSelectOptions(option.options);
	if (flatOptions.length <= 1) return null;

	const isGrouped =
		option.options.length > 0 && "group" in option.options[0];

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

	const isModelOption = option.category === "model";

	if (isModelOption) {
		items = items.map(enrichModelItem);
	}

	const currentItem = items.find((it) => it.value === option.currentValue);
	const baseTitle = option.description ?? option.name;
	return {
		items,
		label: currentItem?.label ?? option.name,
		title: baseTitle,
		triggerTitle:
			isModelOption && currentItem?.description
				? `${baseTitle} — ${currentItem.description}`
				: undefined,
	};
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
	pinnedModelDefault?: PinnedModelDefault;
	onTogglePinConfigOption?: (
		option: SessionConfigOption,
		value: string,
	) => void;
	traceVerbosity: TraceVerbosity;
	onTraceVerbosityChange: (value: TraceVerbosity) => void;
	usage?: SessionUsage;
	modelPickerHandleRef?: React.MutableRefObject<ModelPickerHandle | null>;
	onModelPickerHotkeyClose?: () => void;
	hotkeyManager?: HotkeyManagerLike;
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
	pinnedModelDefault,
	onTogglePinConfigOption,
	traceVerbosity,
	onTraceVerbosityChange,
	usage,
	modelPickerHandleRef,
	onModelPickerHotkeyClose,
	hotkeyManager,
}: InputToolbarProps) {
	const getModelEffortHotkeyHint = useCallback(
		() =>
			formatCommandHotkey(
				hotkeyManager,
				SELECT_MODEL_EFFORT_COMMAND_ID,
				Platform.isMacOS,
			),
		[hotkeyManager],
	);

	const getModeHotkeyHint = useCallback(
		() => formatModeHotkeyHint(hotkeyManager, Platform.isMacOS),
		[hotkeyManager],
	);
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

	const combinedModelEffort = useMemo(() => {
		if (!configOptions || configOptions.length === 0) return null;
		const modelOption = configOptions.find(
			(o) =>
				o.type === "select" &&
				isModelConfigOption(o) &&
				buildSelectDropdownData(o) !== null,
		);
		const effortOption = configOptions.find(
			(o) =>
				o.type === "select" &&
				isEffortConfigOption(o) &&
				buildSelectDropdownData(o) !== null,
		);
		if (
			!modelOption ||
			modelOption.type !== "select" ||
			!effortOption ||
			effortOption.type !== "select"
		) {
			return null;
		}
		const effortData = buildSelectDropdownData(effortOption);
		if (!effortData) return null;
		return {
			modelId: modelOption.id,
			effortId: effortOption.id,
			effortOption,
			effortData,
		};
	}, [configOptions]);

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
				(() => {
					let attachedModelHandle = false;
					return configOptions.map((option) => {
						if (option.type !== "select") return null;
						if (
							combinedModelEffort &&
							option.id === combinedModelEffort.effortId
						) {
							return null;
						}
						const data = buildSelectDropdownData(option);
						if (!data) return null;

						const { items, label, title, triggerTitle } = data;
						const isModeOption =
							option.category === "mode" ||
							findModeConfigOption([option]) !== undefined;
						const isModelOption = option.category === "model";
						const isPinnableOption =
							isModelConfigOption(option) ||
							isEffortConfigOption(option);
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

						if (
							combinedModelEffort &&
							option.id === combinedModelEffort.modelId
						) {
							const { effortOption, effortData } =
								combinedModelEffort;
							const handleProps = !attachedModelHandle
								? {
										hotkeyHandleRef: modelPickerHandleRef,
										onHotkeyClose: onModelPickerHotkeyClose,
										getHotkeyHint: getModelEffortHotkeyHint,
									}
								: {};
							attachedModelHandle = true;
							return (
								<SearchableModelDropdown
									{...dropdownProps}
									{...handleProps}
									searchable={shouldSearchModelList(
										true,
										items.length,
									)}
									pinnedValue={getPinnedValueForOption(
										pinnedModelDefault,
										option,
									)}
									onTogglePin={
										onTogglePinConfigOption
											? (value) =>
													onTogglePinConfigOption(
														option,
														value,
													)
											: undefined
									}
									secondary={{
										label: effortData.label,
										title: effortData.title,
										items: effortData.items,
										currentValue: effortOption.currentValue,
										onChange: (value: string) => {
											onConfigOptionChange?.(
												effortOption.id,
												value,
											);
										},
										pinnedValue: getPinnedValueForOption(
											pinnedModelDefault,
											effortOption,
										),
										onTogglePin: onTogglePinConfigOption
											? (value) =>
													onTogglePinConfigOption(
														effortOption,
														value,
													)
											: undefined,
									}}
								/>
							);
						}

						if (isPinnableOption) {
							const handleProps = !attachedModelHandle
								? {
										hotkeyHandleRef: modelPickerHandleRef,
										onHotkeyClose: onModelPickerHotkeyClose,
										getHotkeyHint: getModelEffortHotkeyHint,
									}
								: {};
							attachedModelHandle = true;
							return (
								<SearchableModelDropdown
									{...dropdownProps}
									{...handleProps}
									triggerTitle={triggerTitle}
									searchable={shouldSearchModelList(
										isModelOption,
										items.length,
									)}
									pinnedValue={getPinnedValueForOption(
										pinnedModelDefault,
										option,
									)}
									onTogglePin={
										onTogglePinConfigOption
											? (value) =>
													onTogglePinConfigOption(
														option,
														value,
													)
											: undefined
									}
								/>
							);
						}

						if (
							shouldSearchModelList(isModelOption, items.length)
						) {
							return (
								<SearchableModelDropdown {...dropdownProps} />
							);
						}

						return (
							<ToolbarDropdown
								{...dropdownProps}
								modePill={isModeOption}
								getHotkeyHint={
									isModeOption ? getModeHotkeyHint : undefined
								}
							/>
						);
					});
				})()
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
								getHotkeyHint={getModeHotkeyHint}
							/>
						)}
				</>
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
