import * as React from "react";
const { useState, useMemo, useCallback, useSyncExternalStore } = React;
import type {
	ElicitationField,
	ElicitationMessageContent,
	ElicitationResponse,
} from "../types/chat";
import type AgentClientPlugin from "../plugin";
import {
	buildElicitationContent,
	buildInitialDraft,
	formatElicitationSummary,
	getFieldDescription,
	getFieldLabel,
	isOtherOption,
	shouldShowElicitationHeader,
	validateElicitationDraft,
	type ElicitationDraft,
	type MultiSelectFieldDraft,
	type SelectFieldDraft,
} from "../services/elicitation-form";
import { LucideIcon } from "./shared/IconButton";

interface ElicitationBlockProps {
	content: ElicitationMessageContent;
	plugin: AgentClientPlugin;
	onRespondElicitation?: (
		requestId: string,
		response: ElicitationResponse,
	) => Promise<void>;
}

/**
 * Subscribe to `settingsService` when available so toggling `showEmojis`
 * updates already-mounted elicitation cards immediately. Falls back to
 * `plugin.settings` in standalone unit tests without a live store.
 */
function useShowEmojis(plugin: AgentClientPlugin): boolean {
	const settingsService = (
		plugin as Partial<Pick<AgentClientPlugin, "settingsService">>
	).settingsService;
	const subscribe = useCallback(
		(onStoreChange: () => void) =>
			settingsService
				? settingsService.subscribe(onStoreChange)
				: () => {},
		[settingsService],
	);
	const getSnapshot = useCallback(
		() =>
			(settingsService?.getSnapshot() ?? plugin.settings)?.displaySettings
				?.showEmojis ?? false,
		[settingsService, plugin],
	);
	return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

function isFieldAnswered(
	field: ElicitationField,
	draft: ElicitationDraft,
): boolean {
	const raw = draft[field.name];
	switch (field.kind) {
		case "single_select": {
			const sel = raw as SelectFieldDraft | undefined;
			if (!sel) return false;
			if (sel.useOther && field.otherFieldName) {
				return Boolean(sel.otherText.trim());
			}
			return Boolean(sel.value);
		}
		case "multi_select": {
			const multi = raw as MultiSelectFieldDraft | undefined;
			if (!multi) return false;
			const hasOther =
				Boolean(field.otherFieldName) &&
				multi.useOther &&
				Boolean(multi.otherText.trim());
			return multi.values.length > 0 || hasOther;
		}
		case "string":
		case "number":
			return typeof raw === "string" && raw.trim().length > 0;
		case "boolean":
			return typeof raw === "boolean";
	}
}

function renderSingleSelectField(
	field: Extract<ElicitationField, { kind: "single_select" }>,
	draft: SelectFieldDraft,
	error: string | undefined,
	onChange: (next: SelectFieldDraft) => void,
) {
	const hasIntegratedOther = Boolean(field.otherFieldName);
	const displayOptions = hasIntegratedOther
		? field.options.filter((opt) => !isOtherOption(opt))
		: field.options;

	return (
		<div className="agent-client-elicitation-options" role="radiogroup">
			{displayOptions.map((opt) => {
				const selected = !draft.useOther && draft.value === opt.value;
				return (
					<label
						key={opt.value}
						className={`agent-client-elicitation-option${selected ? " agent-client-elicitation-option-selected" : ""}`}
					>
						<input
							type="radio"
							name={`elicitation-${field.name}`}
							checked={selected}
							onChange={() =>
								onChange({
									value: opt.value,
									useOther: false,
									otherText: draft.otherText,
								})
							}
						/>
						<span>{opt.label}</span>
					</label>
				);
			})}
			{hasIntegratedOther && (
				<div
					className={`agent-client-elicitation-option agent-client-elicitation-option-other${draft.useOther ? " agent-client-elicitation-option-selected" : ""}`}
				>
					<label className="agent-client-elicitation-other-label">
						<input
							type="radio"
							name={`elicitation-${field.name}`}
							checked={draft.useOther}
							onChange={() =>
								onChange({
									value: "",
									useOther: true,
									otherText: draft.otherText,
								})
							}
						/>
						<span>Other</span>
					</label>
					{draft.useOther && (
						<input
							type="text"
							className="agent-client-elicitation-other-input"
							value={draft.otherText}
							placeholder={
								field.otherPlaceholder || "Type your answer..."
							}
							autoFocus
							onChange={(e) =>
								onChange({
									value: "",
									useOther: true,
									otherText: e.target.value,
								})
							}
						/>
					)}
				</div>
			)}
			{error && (
				<div className="agent-client-elicitation-error">{error}</div>
			)}
		</div>
	);
}

function renderMultiSelectField(
	field: Extract<ElicitationField, { kind: "multi_select" }>,
	draft: MultiSelectFieldDraft,
	error: string | undefined,
	onChange: (next: MultiSelectFieldDraft) => void,
) {
	const hasIntegratedOther = Boolean(field.otherFieldName);
	const displayOptions = hasIntegratedOther
		? field.options.filter((opt) => !isOtherOption(opt))
		: field.options;

	const toggleOption = (value: string) => {
		const exists = draft.values.includes(value);
		const nextValues = exists
			? draft.values.filter((v) => v !== value)
			: [...draft.values, value];
		onChange({ ...draft, values: nextValues });
	};

	return (
		<div className="agent-client-elicitation-options">
			{displayOptions.map((opt) => {
				const selected = draft.values.includes(opt.value);
				return (
					<label
						key={opt.value}
						className={`agent-client-elicitation-option${selected ? " agent-client-elicitation-option-selected" : ""}`}
					>
						<input
							type="checkbox"
							checked={selected}
							onChange={() => toggleOption(opt.value)}
						/>
						<span>{opt.label}</span>
					</label>
				);
			})}
			{hasIntegratedOther && (
				<div
					className={`agent-client-elicitation-option agent-client-elicitation-option-other${draft.useOther ? " agent-client-elicitation-option-selected" : ""}`}
				>
					<label className="agent-client-elicitation-other-label">
						<input
							type="checkbox"
							checked={draft.useOther}
							onChange={(e) =>
								onChange({
									...draft,
									useOther: e.target.checked,
								})
							}
						/>
						<span>Other</span>
					</label>
					{draft.useOther && (
						<input
							type="text"
							className="agent-client-elicitation-other-input"
							value={draft.otherText}
							placeholder={
								field.otherPlaceholder || "Type your answer..."
							}
							autoFocus
							onChange={(e) =>
								onChange({
									...draft,
									otherText: e.target.value,
								})
							}
						/>
					)}
				</div>
			)}
			{error && (
				<div className="agent-client-elicitation-error">{error}</div>
			)}
		</div>
	);
}

export function ElicitationBlock({
	content,
	plugin,
	onRespondElicitation,
}: ElicitationBlockProps) {
	const showEmojis = useShowEmojis(plugin);
	const [draft, setDraft] = useState<ElicitationDraft>(() =>
		buildInitialDraft(content.fields),
	);
	const [showErrors, setShowErrors] = useState(false);
	const [stepIndex, setStepIndex] = useState(0);

	const validation = useMemo(
		() => validateElicitationDraft(content.fields, draft),
		[content.fields, draft],
	);

	// Resolved state: compact Q&A summary or Declined/Cancelled badge
	if (content.response) {
		if (content.response.action !== "accept") {
			const statusLabel =
				content.response.action === "decline"
					? "Declined"
					: "Cancelled";
			return (
				<div className="agent-client-elicitation agent-client-elicitation-resolved">
					<div className="agent-client-elicitation-summary-header">
						{showEmojis && (
							<LucideIcon
								name="help-circle"
								className="agent-client-elicitation-icon"
							/>
						)}
						<span>Question</span>
						<span className="agent-client-elicitation-status-badge">
							{statusLabel}
						</span>
					</div>
				</div>
			);
		}

		const summary = formatElicitationSummary(
			content.fields,
			content.response,
		);
		return (
			<div className="agent-client-elicitation agent-client-elicitation-resolved">
				<div className="agent-client-elicitation-summary-header">
					{showEmojis && (
						<LucideIcon
							name="check-circle-2"
							className="agent-client-elicitation-icon"
						/>
					)}
					<span>Answered</span>
				</div>
				{summary.length > 0 && (
					<div className="agent-client-elicitation-summary-list">
						{summary.map((row, idx) => (
							<div
								key={idx}
								className="agent-client-elicitation-summary-row"
							>
								<span className="agent-client-elicitation-summary-label">
									{row.label}
								</span>
								<span className="agent-client-elicitation-summary-answer">
									{row.answer}
								</span>
							</div>
						))}
					</div>
				)}
			</div>
		);
	}

	// Queued (waiting behind an earlier question)
	if (content.isActive === false) {
		return (
			<div className="agent-client-elicitation agent-client-elicitation-queued">
				{showEmojis && (
					<LucideIcon
						name="clock"
						className="agent-client-elicitation-icon"
					/>
				)}
				<span>Queued question...</span>
			</div>
		);
	}

	const isMultiStep = content.fields.length > 1;
	const clampedStep = Math.min(
		stepIndex,
		Math.max(content.fields.length - 1, 0),
	);
	const currentField = content.fields[clampedStep];
	const visibleFields = isMultiStep
		? currentField
			? [currentField]
			: []
		: content.fields;
	const isFirstStep = clampedStep === 0;
	const isLastStep = clampedStep >= content.fields.length - 1;
	const currentStepError = currentField
		? validation.errors[currentField.name]
		: undefined;
	const invalidEarlierCount = isMultiStep
		? content.fields.filter(
				(f, idx) =>
					idx !== clampedStep && Boolean(validation.errors[f.name]),
			).length
		: 0;

	const handleBack = () => {
		setStepIndex((prev) => Math.max(0, prev - 1));
	};

	const handleNext = () => {
		if (!currentField) return;
		if (currentStepError) {
			setShowErrors(true);
			return;
		}
		setShowErrors(false);
		setStepIndex((prev) =>
			Math.min(content.fields.length - 1, prev + 1),
		);
	};

	const handleSubmit = () => {
		if (!validation.valid) {
			setShowErrors(true);
			if (isMultiStep) {
				const firstInvalidIdx = content.fields.findIndex((f) =>
					Boolean(validation.errors[f.name]),
				);
				if (firstInvalidIdx >= 0) {
					setStepIndex(firstInvalidIdx);
				}
			}
			return;
		}
		if (!onRespondElicitation) return;
		const payload = buildElicitationContent(content.fields, draft);
		void onRespondElicitation(content.requestId, {
			action: "accept",
			content: payload,
		});
	};

	const handleDecline = () => {
		if (!onRespondElicitation) return;
		void onRespondElicitation(content.requestId, { action: "decline" });
	};

	const handleCancel = () => {
		if (!onRespondElicitation) return;
		void onRespondElicitation(content.requestId, { action: "cancel" });
	};

	const showHeader =
		!isMultiStep &&
		shouldShowElicitationHeader(content.message, content.fields);

	return (
		<div
			className={`agent-client-elicitation agent-client-elicitation-active${isMultiStep ? " agent-client-elicitation-stepper" : ""}`}
			onKeyDown={(e) => {
				if (e.key === "Escape") {
					e.stopPropagation();
					handleCancel();
				}
			}}
		>
			{isMultiStep && (
				<div className="agent-client-elicitation-stepper-header">
					<div className="agent-client-elicitation-stepper-title">
						{showEmojis && (
							<LucideIcon
								name="help-circle"
								className="agent-client-elicitation-icon"
							/>
						)}
						<span>
							Question {clampedStep + 1} of{" "}
							{content.fields.length}
						</span>
					</div>
					<div
						className="agent-client-elicitation-stepper-dots"
						role="tablist"
						aria-label="Questions"
					>
						{content.fields.map((field, idx) => {
							const isCurrent = idx === clampedStep;
							const hasErr =
								showErrors &&
								Boolean(validation.errors[field.name]);
							const answered = isFieldAnswered(field, draft);
							const dotClasses = [
								"agent-client-elicitation-step-dot",
								isCurrent ? "is-current" : "",
								hasErr ? "has-error" : "",
								!isCurrent && !hasErr && answered
									? "is-answered"
									: "",
							]
								.filter(Boolean)
								.join(" ");
							return (
								<button
									key={field.name}
									type="button"
									role="tab"
									aria-selected={isCurrent}
									aria-label={`Question ${idx + 1}: ${getFieldLabel(field)}`}
									title={getFieldLabel(field)}
									className={dotClasses}
									onClick={() => setStepIndex(idx)}
								/>
							);
						})}
					</div>
				</div>
			)}
			{showHeader && (
				<div className="agent-client-elicitation-header">
					{showEmojis && (
						<LucideIcon
							name="help-circle"
							className="agent-client-elicitation-icon"
						/>
					)}
					<span>{content.message}</span>
				</div>
			)}
			<div className="agent-client-elicitation-fields">
				{visibleFields.map((field) => {
					const label = getFieldLabel(field);
					const description = getFieldDescription(field);
					const error = showErrors
						? validation.errors[field.name]
						: undefined;

					return (
						<div
							key={field.name}
							className="agent-client-elicitation-field"
						>
							<div className="agent-client-elicitation-field-label">
								{label}
								{field.required && (
									<span
										className="agent-client-elicitation-required"
										aria-hidden="true"
									>
										*
									</span>
								)}
							</div>
							{description && (
								<div className="agent-client-elicitation-field-desc">
									{description}
								</div>
							)}

							{field.kind === "single_select" &&
								renderSingleSelectField(
									field,
									(draft[field.name] as SelectFieldDraft) ?? {
										value: "",
										useOther: false,
										otherText: "",
									},
									error,
									(next) =>
										setDraft((prev) => ({
											...prev,
											[field.name]: next,
										})),
								)}

							{field.kind === "multi_select" &&
								renderMultiSelectField(
									field,
									(draft[
										field.name
									] as MultiSelectFieldDraft) ?? {
										values: [],
										useOther: false,
										otherText: "",
									},
									error,
									(next) =>
										setDraft((prev) => ({
											...prev,
											[field.name]: next,
										})),
								)}

							{field.kind === "string" && (
								<>
									<input
										type="text"
										className="agent-client-elicitation-text-input"
										value={
											typeof draft[field.name] ===
											"string"
												? (draft[field.name] as string)
												: ""
										}
										placeholder="Type your answer..."
										onChange={(e) =>
											setDraft((prev) => ({
												...prev,
												[field.name]: e.target.value,
											}))
										}
										onKeyDown={(e) => {
											if (e.key !== "Enter") return;
											if (isMultiStep && !isLastStep) {
												e.preventDefault();
												handleNext();
											} else if (validation.valid) {
												e.preventDefault();
												handleSubmit();
											}
										}}
									/>
									{error && (
										<div className="agent-client-elicitation-error">
											{error}
										</div>
									)}
								</>
							)}

							{field.kind === "number" && (
								<>
									<input
										type="number"
										className="agent-client-elicitation-number-input"
										step={field.integer ? 1 : "any"}
										min={field.minimum}
										max={field.maximum}
										value={
											typeof draft[field.name] ===
											"string"
												? (draft[field.name] as string)
												: ""
										}
										onChange={(e) =>
											setDraft((prev) => ({
												...prev,
												[field.name]: e.target.value,
											}))
										}
									/>
									{error && (
										<div className="agent-client-elicitation-error">
											{error}
										</div>
									)}
								</>
							)}

							{field.kind === "boolean" && (
								<label className="agent-client-elicitation-option">
									<input
										type="checkbox"
										checked={Boolean(draft[field.name])}
										onChange={(e) =>
											setDraft((prev) => ({
												...prev,
												[field.name]: e.target.checked,
											}))
										}
									/>
									<span>Yes</span>
								</label>
							)}
						</div>
					);
				})}
			</div>
			{isMultiStep && isLastStep && invalidEarlierCount > 0 && (
				<div className="agent-client-elicitation-error">
					{invalidEarlierCount} earlier{" "}
					{invalidEarlierCount === 1 ? "question needs" : "questions need"}{" "}
					an answer.
				</div>
			)}
			<div
				className={`agent-client-elicitation-actions${isMultiStep ? " agent-client-elicitation-actions-stepper" : ""}`}
			>
				{isMultiStep ? (
					<>
						<div className="agent-client-elicitation-actions-nav">
							<button
								type="button"
								className="agent-client-elicitation-back"
								disabled={isFirstStep}
								onClick={handleBack}
							>
								Back
							</button>
							{isLastStep ? (
								<button
									type="button"
									className="mod-cta agent-client-elicitation-submit"
									disabled={!validation.valid}
									onClick={handleSubmit}
								>
									Submit
								</button>
							) : (
								<button
									type="button"
									className="mod-cta agent-client-elicitation-submit agent-client-elicitation-next"
									disabled={Boolean(currentStepError)}
									onClick={handleNext}
								>
									Next
								</button>
							)}
						</div>
						<div className="agent-client-elicitation-actions-secondary">
							<button
								type="button"
								className="agent-client-elicitation-decline"
								onClick={handleDecline}
							>
								Decline
							</button>
							<button
								type="button"
								className="agent-client-elicitation-cancel"
								onClick={handleCancel}
							>
								Cancel
							</button>
						</div>
					</>
				) : (
					<>
						<button
							type="button"
							className="mod-cta agent-client-elicitation-submit"
							disabled={!validation.valid}
							onClick={handleSubmit}
						>
							Submit
						</button>
						<button
							type="button"
							className="agent-client-elicitation-decline"
							onClick={handleDecline}
						>
							Decline
						</button>
						<button
							type="button"
							className="agent-client-elicitation-cancel"
							onClick={handleCancel}
						>
							Cancel
						</button>
					</>
				)}
			</div>
		</div>
	);
}
