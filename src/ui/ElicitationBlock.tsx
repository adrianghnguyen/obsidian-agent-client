import * as React from "react";
const { useState, useMemo } = React;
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
	const showEmojis = plugin.settings.displaySettings.showEmojis;
	const [draft, setDraft] = useState<ElicitationDraft>(() =>
		buildInitialDraft(content.fields),
	);
	const [showErrors, setShowErrors] = useState(false);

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

	const handleSubmit = () => {
		if (!validation.valid) {
			setShowErrors(true);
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

	const showHeader = shouldShowElicitationHeader(
		content.message,
		content.fields,
	);

	return (
		<div
			className="agent-client-elicitation agent-client-elicitation-active"
			onKeyDown={(e) => {
				if (e.key === "Escape") {
					e.stopPropagation();
					handleCancel();
				}
			}}
		>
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
				{content.fields.map((field) => {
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
											if (
												e.key === "Enter" &&
												content.fields.length === 1 &&
												validation.valid
											) {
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
			<div className="agent-client-elicitation-actions">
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
			</div>
		</div>
	);
}
