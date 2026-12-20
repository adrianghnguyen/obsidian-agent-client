import { describe, expect, it } from "vitest";
import {
	detectMention,
	extractMentionTitles,
	removeMentionFromText,
	replaceMention,
} from "../src/utils/mention-parser";

describe("detectMention", () => {
	it("detects standalone [[ and allows spaces inside brackets", () => {
		const text = "open [[My Cool Note";
		expect(detectMention(text, text.length)).toEqual({
			start: 5,
			end: text.length,
			query: "My Cool Note",
		});
	});

	it("returns null once cursor passes closing ]] on standalone [[", () => {
		const text = "open [[My Cool Note]] done";
		expect(detectMention(text, text.length)).toBeNull();
		expect(detectMention(text, 21)).toBeNull();
	});

	it("detects empty standalone [[ trigger", () => {
		expect(detectMention("[[", 2)).toEqual({
			start: 0,
			end: 2,
			query: "",
		});
	});

	it("keeps @[[ starting at @", () => {
		const text = "see @[[My Note";
		expect(detectMention(text, text.length)).toEqual({
			start: 4,
			end: text.length,
			query: "My Note",
		});
	});

	it("returns null once cursor passes closing ]] on @[[", () => {
		const text = "see @[[My Note]] and more";
		expect(detectMention(text, text.length)).toBeNull();
	});

	it("allows spaces and tabs in plain @query", () => {
		const text = "check @my cool note";
		expect(detectMention(text, text.length)).toEqual({
			start: 6,
			end: text.length,
			query: "my cool note",
		});
	});

	it("stops plain @query at newline", () => {
		const text = "check @my note\nnext line";
		expect(detectMention(text, text.length)).toBeNull();
	});

	it("uses whichever trigger (@ or [[) appears last", () => {
		const afterBracket = "see @[[Alpha]] and [[Beta";
		expect(detectMention(afterBracket, afterBracket.length)).toEqual({
			start: 19,
			end: afterBracket.length,
			query: "Beta",
		});

		const afterAt = "see [[Alpha]] and @Beta Note";
		expect(detectMention(afterAt, afterAt.length)).toEqual({
			start: 18,
			end: afterAt.length,
			query: "Beta Note",
		});
	});

	it("normalizes standalone [[, @[[, and plain @ selections to @[[note]]", () => {
		const standalone = detectMention("open [[My Note", 14)!;
		expect(replaceMention("open [[My Note", standalone, "My Note").newText).toBe(
			"open  @[[My Note]] ",
		);

		const atBracket = detectMention("open @[[My Note", 15)!;
		expect(replaceMention("open @[[My Note", atBracket, "My Note").newText).toBe(
			"open  @[[My Note]] ",
		);

		const plainAt = detectMention("open @My Note", 13)!;
		expect(replaceMention("open @My Note", plainAt, "My Note").newText).toBe(
			"open  @[[My Note]] ",
		);
	});
});

describe("extractMentionTitles", () => {
	it("returns referenced note titles in first-seen order", () => {
		expect(
			extractMentionTitles("check @[[Alpha]] and @[[Beta]] please"),
		).toEqual(["Alpha", "Beta"]);
	});

	it("de-duplicates repeated mentions", () => {
		expect(
			extractMentionTitles("@[[Alpha]] then @[[Alpha]] again"),
		).toEqual(["Alpha"]);
	});

	it("ignores selection range suffixes", () => {
		expect(extractMentionTitles("@[[Alpha]]:3-8")).toEqual(["Alpha"]);
	});

	it("returns an empty array when there are no mentions", () => {
		expect(extractMentionTitles("just a plain message")).toEqual([]);
	});
});

describe("removeMentionFromText", () => {
	it("removes a mention and tidies surrounding whitespace", () => {
		expect(removeMentionFromText("check @[[Alpha]] now", "Alpha")).toBe(
			"check now",
		);
	});

	it("removes a mention with a selection range", () => {
		expect(
			removeMentionFromText(
				"@[[Alpha]]:3-8 and more",
				"Alpha",
			),
		).toBe("and more");
	});

	it("removes every occurrence of the same note", () => {
		expect(
			removeMentionFromText("@[[Alpha]] @[[Alpha]] done", "Alpha"),
		).toBe("done");
	});

	it("leaves other mentions intact", () => {
		expect(
			removeMentionFromText("@[[Alpha]] @[[Beta]]", "Alpha"),
		).toBe("@[[Beta]]");
	});

	it("treats regex metacharacters in the title literally", () => {
		expect(
			removeMentionFromText("@[[a.b]] kept", "a.b"),
		).toBe("kept");
	});
});
