import * as React from "react";
const { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } =
	React;
import { createPortal } from "react-dom";
import { setIcon } from "obsidian";

import {
	buildVisibleModelRows,
	emptyModelMatchMessage,
	filterModelOptions,
	findLabelHighlightRanges,
	handleModelSearchKey,
	visibleModelValues,
	type ModelSelectItem,
} from "../utils/model-select-search";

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
}: SearchableModelDropdownProps) {
	const buttonRef = useRef<HTMLButtonElement>(null);
	const chevronRef = useRef<HTMLSpanElement>(null);
	const popoverRef = useRef<HTMLDivElement>(null);
	const searchRef = useRef<HTMLInputElement>(null);
	const [open, setOpen] = useState(false);
	const [query, setQuery] = useState("");
	const [highlighted, setHighlighted] = useState<string | null>(null);
	const [pickedValue, setPickedValue] = useState<string | undefined>(
		currentValue,
	);

	useEffect(() => {
		setPickedValue(currentValue);
	}, [currentValue]);

	useEffect(() => {
		if (chevronRef.current) {
			setIcon(chevronRef.current, "chevron-down");
		}
	}, []);

	const filtered = useMemo(
		() => (searchable ? filterModelOptions(items, query) : items),
		[items, query, searchable],
	);
	const rows = useMemo(() => buildVisibleModelRows(filtered), [filtered]);
	const values = useMemo(() => visibleModelValues(rows), [rows]);

	const closeMenu = useCallback(() => {
		setOpen(false);
		setQuery("");
		setHighlighted(null);
	}, []);

	const selectValue = useCallback(
		(value: string) => {
			setPickedValue(value);
			onChange(value);
			closeMenu();
		},
		[onChange, closeMenu],
	);

	const hasInlinePins = Boolean(onTogglePin);
	const listId = useMemo(
		() => `ac-dropdown-${title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
		[title],
	);

	useLayoutEffect(() => {
		if (!open) return;
		if (searchable) {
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
		const width = searchable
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
		if (searchable) {
			popover.style.setProperty("--ac-model-search-width", `${width}px`);
		} else {
			popover.style.removeProperty("--ac-model-search-width");
		}
		popover.style.setProperty(
			"--ac-model-search-max-height",
			`${maxHeight}px`,
		);
	}, [open, searchable]);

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
				closeMenu();
				buttonRef.current?.focus();
				return;
			}
			if (
				!searchable &&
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
				const activeIdx = buttons.indexOf(
					doc.activeElement as HTMLButtonElement,
				);
				const nextIdx =
					event.key === "ArrowDown"
						? activeIdx < 0
							? 0
							: (activeIdx + 1) % buttons.length
						: activeIdx <= 0
							? buttons.length - 1
							: activeIdx - 1;
				buttons[nextIdx]?.focus();
			}
		};
		doc.addEventListener("mousedown", onDocMouseDown);
		doc.addEventListener("keydown", onDocKeyDown);
		return () => {
			doc.removeEventListener("mousedown", onDocMouseDown);
			doc.removeEventListener("keydown", onDocKeyDown);
		};
	}, [open, closeMenu, searchable]);

	useEffect(() => {
		if (!open || !highlighted) return;
		const selected = popoverRef.current?.querySelector(
			".agent-client-model-search-row.is-highlighted, .agent-client-model-search-option.is-highlighted",
		);
		selected?.scrollIntoView({ block: "nearest" });
	}, [open, highlighted]);

	const chipValue = pickedValue ?? currentValue;
	const chipLabel =
		items.find((item) => item.value === chipValue)?.label ?? label;
	const isChipPinned = Boolean(pinnedValue && chipValue === pinnedValue);
	const pinnedItemLabel = pinnedValue
		? (items.find((item) => item.value === pinnedValue)?.label ??
			pinnedValue)
		: undefined;
	const chipTitle = isChipPinned
		? `${title} (pinned default)`
		: pinnedItemLabel
			? `${title} (default: ${pinnedItemLabel})`
			: title;

	const selectValueAndRestoreFocus = useCallback(
		(value: string) => {
			selectValue(value);
			buttonRef.current?.focus();
		},
		[selectValue],
	);

	const onSearchKeyDown = useCallback(
		(event: React.KeyboardEvent<HTMLInputElement>) => {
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
				closeMenu();
				buttonRef.current?.focus();
				return;
			}
			if (action.type === "highlight") {
				setHighlighted(action.value);
				return;
			}
			if (action.type === "select") {
				selectValueAndRestoreFocus(action.value);
			}
		},
		[values, highlighted, chipValue, closeMenu, selectValueAndRestoreFocus],
	);

	const wrapperClass = [
		"agent-client-toolbar-dropdown",
		isChipPinned ? "is-pinned-value" : undefined,
		className,
	]
		.filter(Boolean)
		.join(" ");

	const popover = open
		? createPortal(
				<div
					ref={popoverRef}
					className={[
						"agent-client-model-search-popover",
						!searchable ? "is-compact" : undefined,
					]
						.filter(Boolean)
						.join(" ")}
					role={hasInlinePins ? "dialog" : "listbox"}
					aria-label={title}
				>
					{searchable ? (
						<input
							ref={searchRef}
							type="search"
							className="agent-client-model-search-input"
							placeholder="Search models"
							value={query}
							aria-label="Search models"
							aria-activedescendant={
								highlighted
									? `${listId}-${highlighted}`
									: undefined
							}
							onChange={(event) => {
								setQuery(event.target.value);
								setHighlighted(null);
							}}
							onKeyDown={onSearchKeyDown}
						/>
					) : (
						<div className="agent-client-model-search-title">
							{title}
						</div>
					)}
					<div
						className="agent-client-model-search-list"
						role={hasInlinePins ? "list" : undefined}
					>
						{filtered.length === 0 ? (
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
								const selected = row.item.value === chipValue;
								const isHighlighted =
									row.item.value === highlighted;
								const isRowPinned =
									pinnedValue !== undefined &&
									row.item.value === pinnedValue;
								const rowOptionId = `${listId}-${row.item.value}`;

								if (!onTogglePin) {
									return (
										<button
											key={row.item.value}
											id={rowOptionId}
											type="button"
											role="option"
											aria-selected={selected}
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
												selectValueAndRestoreFocus(
													row.item.value,
												);
											}}
										>
											<span className="agent-client-model-search-option-label">
												<HighlightedLabel
													text={row.item.label}
													query={query}
												/>
											</span>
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
											type="button"
											aria-current={
												selected ? "true" : undefined
											}
											className={[
												"agent-client-model-search-option",
												selected
													? "is-checked"
													: undefined,
											]
												.filter(Boolean)
												.join(" ")}
											onClick={() => {
												selectValueAndRestoreFocus(
													row.item.value,
												);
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
													query={query}
												/>
											</span>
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
												onTogglePin(row.item.value);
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

	return (
		<>
			<button
				ref={buttonRef}
				type="button"
				className={wrapperClass}
				title={chipTitle}
				aria-expanded={open}
				aria-haspopup={hasInlinePins ? "dialog" : "listbox"}
				onClick={(event) => {
					event.preventDefault();
					event.stopPropagation();
					if (open) {
						closeMenu();
						return;
					}
					setQuery("");
					setHighlighted(null);
					setOpen(true);
				}}
			>
				{isChipPinned && (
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
