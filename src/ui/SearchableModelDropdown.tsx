import * as React from "react";
const {
	useCallback,
	useEffect,
	useId,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} = React;
import { createPortal } from "react-dom";
import { setIcon } from "obsidian";

import { appendHotkeyHint } from "../utils/hotkey-display";
import {
	buildVisibleModelRows,
	emptyModelMatchMessage,
	filterModelOptions,
	findLabelHighlightRanges,
	handleModelSearchKey,
	visibleModelValues,
	type ModelSelectItem,
} from "../utils/model-select-search";

export interface ModelPickerHandle {
	toggleFromHotkey: () => void;
}

export interface SecondarySelectConfig {
	label: string;
	title: string;
	items: ModelSelectItem[];
	currentValue: string | undefined;
	onChange: (value: string) => void;
	pinnedValue?: string;
	onTogglePin?: (value: string) => void;
}

export interface SearchableModelDropdownProps {
	label: string;
	title: string;
	items: ModelSelectItem[];
	currentValue: string | undefined;
	onChange: (value: string) => void;
	className?: string;
	/** Show search input at top of popover. Defaults to true. */
	searchable?: boolean;
	/** Currently pinned default value for this option (if any). */
	pinnedValue?: string;
	/** Toggle pin/unpin for a specific option value without closing the menu. */
	onTogglePin?: (value: string) => void;
	/** Optional second-step option (e.g., effort/thought level after picking a model). */
	secondary?: SecondarySelectConfig;
	/** Optional override for the closed trigger button's hover tooltip (defaults to `title`). */
	triggerTitle?: string;
	/** Imperative handle for toggling this picker from an Obsidian command/hotkey. */
	hotkeyHandleRef?: React.MutableRefObject<ModelPickerHandle | null>;
	/** Called instead of focusing the trigger button when a hotkey-opened picker closes. */
	onHotkeyClose?: () => void;
	/** Live lookup returning the formatted hotkey hint for the trigger tooltip. */
	getHotkeyHint?: () => string | undefined;
}

function LucideIconSpan({
	name,
	className,
}: {
	name: string;
	className: string;
}): React.ReactElement {
	const ref = useRef<HTMLSpanElement>(null);
	useEffect(() => {
		if (ref.current) {
			setIcon(ref.current, name);
		}
	}, [name]);
	return <span ref={ref} className={className} aria-hidden="true" />;
}

function HighlightedLabel({
	text,
	query,
}: {
	text: string;
	query: string;
}): React.ReactElement {
	const ranges = findLabelHighlightRanges(text, query);
	if (ranges.length === 0) {
		return <>{text}</>;
	}
	const parts: React.ReactNode[] = [];
	let cursor = 0;
	ranges.forEach(([start, end], index) => {
		if (start > cursor) {
			parts.push(text.slice(cursor, start));
		}
		parts.push(
			<span
				key={`${start}-${end}-${index}`}
				className="agent-client-model-search-match"
			>
				{text.slice(start, end)}
			</span>,
		);
		cursor = end;
	});
	if (cursor < text.length) {
		parts.push(text.slice(cursor));
	}
	return <>{parts}</>;
}

/**
 * Popover dropdown for model and effort config options.
 * Supports optional search (>10 models) and per-row inline pin toggles so
 * users can pin a default for new chats independently of the active chat value.
 */
export function SearchableModelDropdown({
	label,
	title,
	items,
	currentValue,
	onChange,
	className,
	searchable = true,
	pinnedValue,
	onTogglePin,
	secondary,
	triggerTitle,
	hotkeyHandleRef,
	onHotkeyClose,
	getHotkeyHint,
}: SearchableModelDropdownProps) {
	const buttonRef = useRef<HTMLButtonElement>(null);
	const chevronRef = useRef<HTMLSpanElement>(null);
	const popoverRef = useRef<HTMLDivElement>(null);
	const searchRef = useRef<HTMLInputElement>(null);
	const openedByHotkeyRef = useRef(false);
	const chipTitleRef = useRef(title);
	const [open, setOpen] = useState(false);
	const [step, setStep] = useState<"primary" | "secondary">("primary");
	const [query, setQuery] = useState("");
	const [highlighted, setHighlighted] = useState<string | null>(null);
	const [hotkeyHint, setHotkeyHint] = useState<string | undefined>(() =>
		getHotkeyHint?.(),
	);
	const [pickedValue, setPickedValue] = useState<string | undefined>(
		currentValue,
	);
	const [pickedSecondaryValue, setPickedSecondaryValue] = useState<
		string | undefined
	>(secondary?.currentValue);

	useEffect(() => {
		setHotkeyHint(getHotkeyHint?.());
	}, [getHotkeyHint]);

	const refreshHotkeyHint = useCallback(() => {
		const nextHint = getHotkeyHint?.();
		setHotkeyHint(nextHint);
		const nextDisplayTitle = appendHotkeyHint(
			chipTitleRef.current,
			nextHint,
		);
		buttonRef.current?.setAttribute("aria-label", nextDisplayTitle);
		buttonRef.current?.setAttribute("title", nextDisplayTitle);
	}, [getHotkeyHint]);

	useEffect(() => {
		setPickedValue(currentValue);
	}, [currentValue]);

	useEffect(() => {
		setPickedSecondaryValue(secondary?.currentValue);
	}, [secondary?.currentValue]);

	useEffect(() => {
		if (chevronRef.current) {
			setIcon(chevronRef.current, "chevron-down");
		}
	}, []);

	const isSecondaryStep = step === "secondary" && Boolean(secondary);

	const filtered = useMemo(
		() => (searchable ? filterModelOptions(items, query) : items),
		[items, query, searchable],
	);
	const primaryRows = useMemo(
		() => buildVisibleModelRows(filtered),
		[filtered],
	);
	const secondaryRows = useMemo(
		() => (secondary ? buildVisibleModelRows(secondary.items) : []),
		[secondary],
	);
	const rows = isSecondaryStep ? secondaryRows : primaryRows;
	const values = useMemo(
		() => visibleModelValues(primaryRows),
		[primaryRows],
	);

	const closeMenu = useCallback(() => {
		openedByHotkeyRef.current = false;
		setOpen(false);
		setStep("primary");
		setQuery("");
		setHighlighted(null);
	}, []);

	const closeAndRestoreFocus = useCallback(() => {
		const fromHotkey = openedByHotkeyRef.current;
		closeMenu();
		if (fromHotkey && onHotkeyClose) {
			onHotkeyClose();
		} else {
			buttonRef.current?.focus();
		}
	}, [closeMenu, onHotkeyClose]);

	useEffect(() => {
		if (
			open &&
			step === "secondary" &&
			(!secondary || secondary.items.length === 0)
		) {
			closeAndRestoreFocus();
		}
	}, [open, step, secondary, closeAndRestoreFocus]);

	const hasSecondary = Boolean(secondary && secondary.items.length > 0);
	const chipValue = pickedValue ?? currentValue;

	useEffect(() => {
		if (!hotkeyHandleRef) return;
		hotkeyHandleRef.current = {
			toggleFromHotkey: () => {
				if (open) {
					closeAndRestoreFocus();
					return;
				}
				openedByHotkeyRef.current = true;
				setStep("primary");
				setQuery("");
				setHighlighted(chipValue ?? null);
				setOpen(true);
			},
		};
		return () => {
			hotkeyHandleRef.current = null;
		};
	}, [hotkeyHandleRef, open, closeAndRestoreFocus, chipValue]);

	const selectPrimaryValue = useCallback(
		(value: string) => {
			setPickedValue(value);
			if (value !== chipValue) {
				onChange(value);
			}
			const pickedItem = items.find((item) => item.value === value);
			if (hasSecondary && !pickedItem?.noSecondaryStep) {
				setQuery("");
				setHighlighted(
					pickedSecondaryValue ??
						secondary?.currentValue ??
						secondary?.items[0]?.value ??
						null,
				);
				setStep("secondary");
			} else {
				closeAndRestoreFocus();
			}
		},
		[
			chipValue,
			items,
			onChange,
			hasSecondary,
			pickedSecondaryValue,
			secondary,
			closeAndRestoreFocus,
		],
	);

	const selectSecondaryValue = useCallback(
		(value: string) => {
			if (!secondary) return;
			setPickedSecondaryValue(value);
			secondary.onChange(value);
			closeAndRestoreFocus();
		},
		[secondary, closeAndRestoreFocus],
	);

	const activeTitle = isSecondaryStep && secondary ? secondary.title : title;
	const activePinnedValue =
		isSecondaryStep && secondary ? secondary.pinnedValue : pinnedValue;
	const activeOnTogglePin =
		isSecondaryStep && secondary ? secondary.onTogglePin : onTogglePin;
	const activeValue = isSecondaryStep
		? (pickedSecondaryValue ?? secondary?.currentValue)
		: chipValue;
	const hasInlinePins = Boolean(activeOnTogglePin);
	const triggerHasDialog = Boolean(
		onTogglePin || secondary?.onTogglePin || hasSecondary,
	);
	const showSearch = !isSecondaryStep && searchable;
	const isCompactPopover = isSecondaryStep || !searchable;

	const baseId = useId();
	const listId = `${baseId}-${activeTitle.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;

	useLayoutEffect(() => {
		if (!open) return;
		if (showSearch) {
			searchRef.current?.focus();
		} else {
			// Move focus into compact popover so keyboard users can tab/select/escape naturally.
			const target =
				popoverRef.current?.querySelector<HTMLButtonElement>(
					".agent-client-model-search-option.is-checked",
				) ??
				popoverRef.current?.querySelector<HTMLButtonElement>(
					".agent-client-model-search-option",
				);
			target?.focus();
		}
		const popover = popoverRef.current;
		const anchor = buttonRef.current?.getBoundingClientRect();
		if (!popover || !anchor) return;
		const view = buttonRef.current?.ownerDocument?.defaultView ?? window;
		const gap = 6;
		const margin = 8;
		const width = showSearch
			? Math.min(320, view.innerWidth - margin * 2)
			: Math.min(
					Math.max(popover.offsetWidth, 168),
					320,
					view.innerWidth - margin * 2,
				);
		let left = anchor.left;
		left = Math.max(
			margin,
			Math.min(left, view.innerWidth - width - margin),
		);
		const bottom = view.innerHeight - anchor.top + gap;
		const maxHeight = Math.max(120, anchor.top - margin - gap);
		popover.style.setProperty("--ac-model-search-left", `${left}px`);
		popover.style.setProperty("--ac-model-search-bottom", `${bottom}px`);
		if (showSearch) {
			popover.style.setProperty("--ac-model-search-width", `${width}px`);
		} else {
			popover.style.removeProperty("--ac-model-search-width");
		}
		popover.style.setProperty(
			"--ac-model-search-max-height",
			`${maxHeight}px`,
		);
	}, [open, showSearch, step]);

	useEffect(() => {
		if (!open) return;
		const doc = buttonRef.current?.ownerDocument ?? document;
		const onDocMouseDown = (event: MouseEvent) => {
			const target = event.target as Node | null;
			if (!target) return;
			if (buttonRef.current?.contains(target)) return;
			if (popoverRef.current?.contains(target)) return;
			closeMenu();
		};
		const onDocKeyDown = (event: KeyboardEvent) => {
			if (event.key === "Escape") {
				event.preventDefault();
				event.stopPropagation();
				closeAndRestoreFocus();
				return;
			}
			if (event.altKey || event.ctrlKey || event.metaKey) {
				return;
			}
			const activeEl = doc.activeElement;
			const focusInScope =
				!activeEl ||
				activeEl === doc.body ||
				activeEl === buttonRef.current ||
				Boolean(popoverRef.current?.contains(activeEl));
			if (!focusInScope) return;
			const isTextInput =
				activeEl instanceof HTMLInputElement ||
				activeEl instanceof HTMLTextAreaElement ||
				(activeEl instanceof HTMLElement && activeEl.isContentEditable);

			if (
				!isSecondaryStep &&
				hasSecondary &&
				event.key === "ArrowRight" &&
				!isTextInput
			) {
				event.preventDefault();
				event.stopPropagation();
				const activeOption =
					activeEl
						?.closest(".agent-client-model-search-row")
						?.querySelector<HTMLButtonElement>(
							".agent-client-model-search-option",
						) ?? (activeEl as HTMLButtonElement | null);
				const targetVal =
					activeOption?.getAttribute("data-option-value") ??
					highlighted ??
					chipValue ??
					items[0]?.value;
				if (targetVal) {
					const targetItem = items.find(
						(item) => item.value === targetVal,
					);
					if (!targetItem?.noSecondaryStep) {
						selectPrimaryValue(targetVal);
					}
				}
				return;
			}
			if (
				isSecondaryStep &&
				(event.key === "ArrowLeft" || event.key === "Backspace") &&
				!isTextInput
			) {
				event.preventDefault();
				event.stopPropagation();
				setQuery("");
				setHighlighted(chipValue ?? null);
				setStep("primary");
				return;
			}
			if (
				!showSearch &&
				(event.key === "ArrowDown" || event.key === "ArrowUp")
			) {
				const buttons = Array.from(
					popoverRef.current?.querySelectorAll<HTMLButtonElement>(
						".agent-client-model-search-option",
					) ?? [],
				);
				if (buttons.length === 0) return;
				event.preventDefault();
				event.stopPropagation();
				const activeOption =
					activeEl
						?.closest(".agent-client-model-search-row")
						?.querySelector<HTMLButtonElement>(
							".agent-client-model-search-option",
						) ?? (activeEl as HTMLButtonElement | null);
				const activeIdx = activeOption
					? buttons.indexOf(activeOption)
					: -1;
				const nextIdx =
					event.key === "ArrowDown"
						? activeIdx < 0
							? 0
							: (activeIdx + 1) % buttons.length
						: activeIdx <= 0
							? buttons.length - 1
							: activeIdx - 1;
				const nextBtn = buttons[nextIdx];
				setHighlighted(
					nextBtn?.getAttribute("data-option-value") ?? null,
				);
				nextBtn?.focus();
			}
		};
		doc.addEventListener("mousedown", onDocMouseDown);
		doc.addEventListener("keydown", onDocKeyDown);
		return () => {
			doc.removeEventListener("mousedown", onDocMouseDown);
			doc.removeEventListener("keydown", onDocKeyDown);
		};
	}, [
		open,
		closeMenu,
		closeAndRestoreFocus,
		showSearch,
		isSecondaryStep,
		hasSecondary,
		highlighted,
		chipValue,
		items,
		selectPrimaryValue,
	]);

	useEffect(() => {
		if (!open || !highlighted) return;
		const selected = popoverRef.current?.querySelector(
			".agent-client-model-search-row.is-highlighted, .agent-client-model-search-option.is-highlighted",
		);
		selected?.scrollIntoView?.({ block: "nearest" });
	}, [open, highlighted]);

	const primaryChipLabel =
		items.find((item) => item.value === chipValue)?.label ?? label;
	const pinnedItemLabel = pinnedValue
		? (items.find((item) => item.value === pinnedValue)?.label ??
			pinnedValue)
		: undefined;

	const secondaryChipValue = pickedSecondaryValue ?? secondary?.currentValue;
	const secondaryChipLabel = secondary
		? (secondary.items.find((item) => item.value === secondaryChipValue)
				?.label ?? secondary.label)
		: undefined;
	const secondaryPinnedItemLabel = secondary?.pinnedValue
		? (secondary.items.find((item) => item.value === secondary.pinnedValue)
				?.label ?? secondary.pinnedValue)
		: undefined;

	const chipLabel = secondaryChipLabel
		? `${primaryChipLabel} · ${secondaryChipLabel}`
		: primaryChipLabel;

	let isChipPinned = false;
	let isPartialPin = false;
	let chipTitle: string;
	if (secondary) {
		const hasPrimaryPin = Boolean(pinnedValue);
		const hasSecondaryPin = Boolean(secondary.pinnedValue);
		const hasAnyPin = hasPrimaryPin || hasSecondaryPin;
		const primaryMatches =
			hasPrimaryPin && chipValue === pinnedValue;
		const secondaryMatches =
			hasSecondaryPin && secondaryChipValue === secondary.pinnedValue;
		const combinedTitle = `${title} & ${secondary.title}`;

		if (hasPrimaryPin && hasSecondaryPin && primaryMatches && secondaryMatches) {
			isChipPinned = true;
			chipTitle = `${combinedTitle} (pinned default)`;
		} else if (hasAnyPin) {
			const parts: string[] = [];
			if (pinnedItemLabel) {
				parts.push(`${title}: ${pinnedItemLabel}`);
			} else {
				parts.push(`${title}: not pinned`);
			}
			if (secondaryPinnedItemLabel) {
				parts.push(`${secondary.title}: ${secondaryPinnedItemLabel}`);
			} else {
				parts.push(`${secondary.title}: not pinned`);
			}
			const onlyOnePinnedAndMatches =
				(hasPrimaryPin && !hasSecondaryPin && primaryMatches) ||
				(!hasPrimaryPin && hasSecondaryPin && secondaryMatches);
			if (onlyOnePinnedAndMatches) {
				isPartialPin = true;
			}
			chipTitle = `${combinedTitle} (default: ${parts.join(", ")})`;
		} else {
			chipTitle = combinedTitle;
		}
	} else {
		isChipPinned = Boolean(pinnedValue && chipValue === pinnedValue);
		const baseChipTitle = triggerTitle ?? title;
		chipTitle = isChipPinned
			? `${baseChipTitle} (pinned default)`
			: pinnedItemLabel
				? `${baseChipTitle} (default: ${pinnedItemLabel})`
				: baseChipTitle;
	}
	chipTitleRef.current = chipTitle;

	const onSearchKeyDown = useCallback(
		(event: React.KeyboardEvent<HTMLInputElement>) => {
			if (
				event.key === "ArrowRight" &&
				hasSecondary &&
				query === ""
			) {
				const targetVal = highlighted ?? chipValue ?? values[0];
				if (targetVal) {
					event.preventDefault();
					event.stopPropagation();
					const targetItem = items.find(
						(item) => item.value === targetVal,
					);
					if (!targetItem?.noSecondaryStep) {
						selectPrimaryValue(targetVal);
					}
				}
				return;
			}
			const action = handleModelSearchKey({
				key: event.key,
				visibleValues: values,
				highlighted,
				currentValue: chipValue,
			});
			if (action.type === "none") return;
			event.preventDefault();
			event.stopPropagation();
			if (action.type === "close") {
				closeAndRestoreFocus();
				return;
			}
			if (action.type === "highlight") {
				setHighlighted(action.value);
				return;
			}
			if (action.type === "select") {
				selectPrimaryValue(action.value);
			}
		},
		[
			hasSecondary,
			query,
			values,
			items,
			highlighted,
			chipValue,
			closeAndRestoreFocus,
			selectPrimaryValue,
		],
	);

	const wrapperClass = [
		"agent-client-toolbar-dropdown",
		isChipPinned ? "is-pinned-value" : undefined,
		isPartialPin ? "is-partial-pin" : undefined,
		className,
	]
		.filter(Boolean)
		.join(" ");

	const activeQuery = isSecondaryStep ? "" : query;
	const handleSelectRow = isSecondaryStep
		? selectSecondaryValue
		: selectPrimaryValue;
	const listRole = hasInlinePins
		? "list"
		: hasSecondary
			? "listbox"
			: undefined;

	const popover = open
		? createPortal(
				<div
					ref={popoverRef}
					className={[
						"agent-client-model-search-popover",
						isCompactPopover ? "is-compact" : undefined,
					]
						.filter(Boolean)
						.join(" ")}
					role={
						hasInlinePins || hasSecondary ? "dialog" : "listbox"
					}
					aria-label={activeTitle}
				>
					{isSecondaryStep && secondary ? (
						<div className="agent-client-model-search-step-header">
							<button
								type="button"
								className="agent-client-model-search-back"
								aria-label="Back to models"
								title={`Back to models (${primaryChipLabel}) — ← or Backspace`}
								onClick={(event) => {
									event.preventDefault();
									event.stopPropagation();
									setQuery("");
									setHighlighted(chipValue ?? null);
									setStep("primary");
								}}
							>
								<LucideIconSpan
									name="arrow-left"
									className="agent-client-model-search-back-icon"
								/>
								<span className="agent-client-model-search-back-label">
									{primaryChipLabel}
								</span>
							</button>
							<span className="agent-client-model-search-step-title">
								{secondary.title}
							</span>
						</div>
					) : showSearch ? (
						<>
							{hasSecondary && secondary && (
								<div className="agent-client-model-search-step-header is-primary-step">
									<span className="agent-client-model-search-title-inline">
										{title}
									</span>
									<span
										className="agent-client-model-search-step-title"
										title="Press Enter or → to choose after selecting a model"
									>
										Next: {secondary.title}
									</span>
								</div>
							)}
							<input
								ref={searchRef}
								type="search"
								role={hasInlinePins ? undefined : "combobox"}
								aria-expanded={
									hasInlinePins ? undefined : open
								}
								aria-controls={
									hasInlinePins ? undefined : listId
								}
								aria-autocomplete={
									hasInlinePins ? undefined : "list"
								}
								className="agent-client-model-search-input"
								placeholder="Search models"
								value={query}
								aria-label="Search models"
								aria-activedescendant={
									!hasInlinePins && highlighted
										? `${listId}-${highlighted}`
										: undefined
								}
								onChange={(event) => {
									setQuery(event.target.value);
									setHighlighted(null);
								}}
								onKeyDown={onSearchKeyDown}
							/>
						</>
					) : hasSecondary && secondary ? (
						<div className="agent-client-model-search-step-header is-primary-step">
							<span className="agent-client-model-search-title-inline">
								{title}
							</span>
							<span
								className="agent-client-model-search-step-title"
								title="Press Enter or → to choose after selecting a model"
							>
								Next: {secondary.title}
							</span>
						</div>
					) : (
						<div className="agent-client-model-search-title">
							{title}
						</div>
					)}
					<div
						id={listId}
						className="agent-client-model-search-list"
						role={listRole}
					>
						{!isSecondaryStep && filtered.length === 0 ? (
							<div className="agent-client-model-search-empty">
								{emptyModelMatchMessage(query)}
							</div>
						) : (
							rows.map((row) => {
								if (row.kind === "header") {
									return (
										<div
											key={`header-${row.name}`}
											className="agent-client-model-search-header"
										>
											{row.name}
										</div>
									);
								}
								const selected = row.item.value === activeValue;
								const isHighlighted =
									row.item.value === highlighted;
								const isRowPinned =
									activePinnedValue !== undefined &&
									row.item.value === activePinnedValue;
								const rowOptionId = `${listId}-${row.item.value}`;

								const rowAriaLabel =
									!isSecondaryStep && row.item.hint
										? `${row.item.label}, ${row.item.hint}${row.item.description ? `. ${row.item.description}` : ""}`
										: undefined;

								if (!activeOnTogglePin) {
									return (
										<button
											key={row.item.value}
											id={rowOptionId}
											data-option-value={row.item.value}
											type="button"
											role="option"
											aria-selected={selected}
											aria-label={rowAriaLabel}
											title={row.item.description}
											className={[
												"agent-client-model-search-option",
												selected
													? "is-checked"
													: undefined,
												isHighlighted
													? "is-highlighted"
													: undefined,
											]
												.filter(Boolean)
												.join(" ")}
											onMouseEnter={() => {
												setHighlighted(row.item.value);
											}}
											onClick={() => {
												handleSelectRow(row.item.value);
											}}
										>
											<span className="agent-client-model-search-option-label">
												<HighlightedLabel
													text={row.item.label}
													query={activeQuery}
												/>
											</span>
											{!isSecondaryStep &&
												row.item.hint && (
													<span
														className="agent-client-model-search-hint"
														aria-hidden="true"
													>
														{row.item.hint}
													</span>
												)}
										</button>
									);
								}

								const staticPinAriaLabel = `Pin ${row.item.label} as default`;
								const pinTitle = isRowPinned
									? `Unpin ${row.item.label} as default`
									: staticPinAriaLabel;

								return (
									<div
										key={row.item.value}
										role="listitem"
										className={[
											"agent-client-model-search-row",
											selected ? "is-checked" : undefined,
											isHighlighted
												? "is-highlighted"
												: undefined,
										]
											.filter(Boolean)
											.join(" ")}
										onMouseEnter={() => {
											setHighlighted(row.item.value);
										}}
									>
										<button
											id={rowOptionId}
											data-option-value={row.item.value}
											type="button"
											aria-current={
												selected ? "true" : undefined
											}
											aria-label={rowAriaLabel}
											title={row.item.description}
											className={[
												"agent-client-model-search-option",
												selected
													? "is-checked"
													: undefined,
											]
												.filter(Boolean)
												.join(" ")}
											onClick={() => {
												handleSelectRow(row.item.value);
											}}
										>
											<span
												className="agent-client-model-search-check"
												aria-hidden="true"
											>
												{selected && (
													<LucideIconSpan
														name="check"
														className="agent-client-model-search-check-icon"
													/>
												)}
											</span>
											<span className="agent-client-model-search-option-label">
												<HighlightedLabel
													text={row.item.label}
													query={activeQuery}
												/>
											</span>
											{!isSecondaryStep &&
											row.item.hint ? (
												<span
													className="agent-client-model-search-hint"
													aria-hidden="true"
												>
													{row.item.hint}
												</span>
											) : (
												!isSecondaryStep &&
												hasSecondary &&
												!row.item.noSecondaryStep && (
													<LucideIconSpan
														name="chevron-right"
														className="agent-client-model-search-next-icon"
													/>
												)
											)}
										</button>
										<button
											type="button"
											className={[
												"agent-client-option-pin-button",
												isRowPinned
													? "is-pinned"
													: undefined,
											]
												.filter(Boolean)
												.join(" ")}
											aria-pressed={isRowPinned}
											aria-label={staticPinAriaLabel}
											title={pinTitle}
											onMouseDown={(event) => {
												event.stopPropagation();
											}}
											onClick={(event) => {
												event.preventDefault();
												event.stopPropagation();
												activeOnTogglePin(
													row.item.value,
												);
											}}
										>
											<LucideIconSpan
												name="pin"
												className="agent-client-option-pin-icon"
											/>
										</button>
									</div>
								);
							})
						)}
					</div>
				</div>,
				(buttonRef.current?.ownerDocument ?? document).body,
			)
		: null;

	const displayTitle = appendHotkeyHint(chipTitle, hotkeyHint);

	return (
		<>
			<button
				ref={buttonRef}
				type="button"
				className={wrapperClass}
				title={displayTitle}
				aria-label={displayTitle}
				data-tooltip-position="top"
				aria-expanded={open}
				aria-haspopup={triggerHasDialog ? "dialog" : "listbox"}
				onMouseEnter={refreshHotkeyHint}
				onFocus={refreshHotkeyHint}
				onClick={(event) => {
					event.preventDefault();
					event.stopPropagation();
					openedByHotkeyRef.current = false;
					if (open) {
						closeMenu();
						return;
					}
					setStep("primary");
					setQuery("");
					setHighlighted(null);
					setOpen(true);
				}}
			>
				{(isChipPinned || isPartialPin) && (
					<LucideIconSpan
						name="pin"
						className="agent-client-toolbar-dropdown-pin"
					/>
				)}
				<span className="agent-client-toolbar-dropdown-label-area">
					<span className="agent-client-toolbar-dropdown-label">
						{chipLabel}
					</span>
				</span>
				<span
					ref={chevronRef}
					className="agent-client-toolbar-dropdown-chevron"
					aria-hidden="true"
				/>
			</button>
			{popover}
		</>
	);
}
