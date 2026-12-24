import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Plugin } from "obsidian";
import { VoiceInputModule } from "../../src/voice-input/VoiceInputModule";
import { createFakeSocket, createFakeRecorder, createFakeSink } from "./fixtures";
import { LiveTranscriber } from "../../src/voice-input/LiveTranscriber";
import type { TranscriptSink } from "../../src/voice-input/types";
import type { VoiceInputSettings } from "../../src/voice-input/VoiceInputSettings";

function createPluginStub(overrides: {
	secretStorageGet?: string | null;
} = {}): Plugin {
	return {
		addCommand: vi.fn(),
		app: {
			secretStorage: {
				getSecret: vi.fn(() => overrides.secretStorageGet ?? null),
				setSecret: vi.fn(),
			},
			workspace: { trigger: vi.fn() },
		},
	} as unknown as Plugin;
}

const TEST_SETTINGS: VoiceInputSettings = {
	enabled: true,
	geminiApiKeySecretId: "agent-client-gemini-live-api-key",
	model: "gemini-3.5-transcribe-live",
	transcriptionMode: "smart",
	languageCodes: "",
	customVocabulary: "",
	audioDeviceId: "default",
	silenceDurationMs: 2000,
	flushDelayMs: 1000,
	prefixPaddingMs: 300,
	startOfSpeechSensitivity: "START_SENSITIVITY_HIGH",
	endOfSpeechSensitivity: "END_SENSITIVITY_LOW",
};

describe("VoiceInputModule", () => {
	let module: VoiceInputModule;
	let plugin: Plugin;
	let sink: TranscriptSink;
	let fakeTranscriber: LiveTranscriber;
	let socketBundle: ReturnType<typeof createFakeSocket>;

	beforeEach(() => {
		plugin = createPluginStub({ secretStorageGet: "test-key" });
		sink = createFakeSink();

		socketBundle = createFakeSocket();
		const recorder = createFakeRecorder();
		fakeTranscriber = new LiveTranscriber("key", "model", {
			createSocket: () => socketBundle.socket,
			audioSource: recorder,
		});

		// Inject the fake transcriber via the factory parameter
		module = new VoiceInputModule(
			plugin,
			{ ...TEST_SETTINGS },
			() => fakeTranscriber,
		);
	});

	it("is idle after construction", () => {
		expect(module.isListening).toBe(false);
	});

	it("refuses to start without API key via onError", async () => {
		const noKeyPlugin = createPluginStub({ secretStorageGet: null });
		const noKeyModule = new VoiceInputModule(
			noKeyPlugin,
			{ ...TEST_SETTINGS },
			() => fakeTranscriber,
		);
		await noKeyModule.startListening(sink);
		expect(sink.onError).toHaveBeenCalledWith(
			"Add your Gemini API key in Voice Input settings",
		);
		expect(noKeyModule.isListening).toBe(false);
	});

	it("startListening delegates to the transcriber", async () => {
		const startPromise = module.startListening(sink);
		socketBundle.socket.onopen?.();
		socketBundle.socket.onmessage?.({
			data: JSON.stringify({ setupComplete: true }),
		});
		await startPromise;
		expect(module.isListening).toBe(true);
	});

	it("stopListening is safe when not listening", async () => {
		await module.stopListening();
		expect(module.isListening).toBe(false);
	});

	it("dispose cleans up", () => {
		module.dispose();
		expect(module.isListening).toBe(false);
	});

	it("updateSettings stores new settings", () => {
		const newSettings = { ...TEST_SETTINGS, model: "gemini-3.0-flash-live" };
		module.updateSettings(newSettings);
	});

	it("registerCommands adds a checkCallback command", () => {
		module.registerCommands();
		expect(plugin.addCommand).toHaveBeenCalledWith(
			expect.objectContaining({
				id: "voice-input-toggle",
			}),
		);
		const command = vi.mocked(plugin.addCommand).mock.calls[0][0];
		expect(typeof command.checkCallback).toBe("function");
		expect(command.checkCallback?.(true)).toBe(true);
		expect(plugin.app.workspace.trigger).not.toHaveBeenCalled();
		expect(command.checkCallback?.(false)).toBe(true);
		expect(plugin.app.workspace.trigger).toHaveBeenCalledWith(
			"agent-client:voice-input-toggle",
			undefined,
		);
	});

	it("registerCommands honors canToggle gate and forwards targetViewId", () => {
		let allowed = false;
		module.registerCommands({
			canToggle: () => allowed,
			getTargetViewId: () => "chat-view-42",
		});
		const command = vi.mocked(plugin.addCommand).mock.calls[0][0];

		expect(command.checkCallback?.(true)).toBe(false);
		expect(command.checkCallback?.(false)).toBe(false);
		expect(plugin.app.workspace.trigger).not.toHaveBeenCalled();

		allowed = true;
		expect(command.checkCallback?.(true)).toBe(true);
		expect(plugin.app.workspace.trigger).not.toHaveBeenCalled();

		expect(command.checkCallback?.(false)).toBe(true);
		expect(plugin.app.workspace.trigger).toHaveBeenCalledWith(
			"agent-client:voice-input-toggle",
			"chat-view-42",
		);
	});

	it("startMicTest captures without a transcriber and reports a level", async () => {
		const fakeStream = {
			getTracks: () => [],
		} as unknown as MediaStream;
		const getUserMedia = vi.fn(async () => fakeStream);
		Object.defineProperty(globalThis, "navigator", {
			value: { mediaDevices: { getUserMedia } },
			configurable: true,
			writable: true,
		});
		const fakeCtx = {
			sampleRate: 16000,
			state: "running",
			createMediaStreamSource: () => ({ connect: vi.fn(), disconnect: vi.fn() }),
			audioWorklet: { addModule: vi.fn(async () => undefined) },
			createAnalyser: () => ({
				fftSize: 256,
				smoothingTimeConstant: 0.7,
				frequencyBinCount: 128,
				getByteFrequencyData: (out: Uint8Array) => out.fill(0),
				connect: vi.fn(),
				disconnect: vi.fn(),
			}),
			createGain: () => ({ gain: { value: 0 }, connect: vi.fn(), disconnect: vi.fn() }),
			resume: vi.fn(async () => undefined),
			close: vi.fn(async () => undefined),
			destination: {},
		} as unknown as AudioContext;
		(globalThis as unknown as Record<string, unknown>).AudioContext = function () {
			return fakeCtx;
		};
		(globalThis as unknown as Record<string, unknown>).AudioWorkletNode =
			function () {
				return {
					port: { onmessage: null },
					connect: vi.fn(),
					disconnect: vi.fn(),
				};
			};
		(globalThis as unknown as Record<string, unknown>).Blob = class {
			constructor(public readonly parts: unknown[]) {}
		};
		(globalThis as unknown as Record<string, unknown>).URL = {
			createObjectURL: vi.fn(() => "blob:agent-client-pcm-capture"),
			revokeObjectURL: vi.fn(),
		};

		expect(module.isTestingMic).toBe(false);
		expect(module.getTestLevel()).toBe(0);

		await expect(module.startMicTest()).resolves.toBe(true);
		expect(module.isTestingMic).toBe(true);
		expect(getUserMedia).toHaveBeenCalled();

		module.stopMicTest();
		expect(module.isTestingMic).toBe(false);
	});

	it("startMicTest returns false when mic access fails", async () => {
		Object.defineProperty(globalThis, "navigator", {
			value: {
				mediaDevices: {
					getUserMedia: vi.fn(async () => {
						throw new Error("denied");
					}),
				},
			},
			configurable: true,
			writable: true,
		});
		await expect(module.startMicTest()).resolves.toBe(false);
		expect(module.isTestingMic).toBe(false);
	});

	it("getAudioLevel is 0 when idle and matches recorder when active", async () => {
		const recorder = createFakeRecorder();
		fakeTranscriber = new LiveTranscriber("key", "model", {
			createSocket: () => socketBundle.socket,
			audioSource: recorder,
			flushDelayMs: 0,
		});
		module = new VoiceInputModule(
			plugin,
			{ ...TEST_SETTINGS },
			() => fakeTranscriber,
		);

		expect(module.getAudioLevel()).toBe(0);

		const startPromise = module.startListening(sink);
		socketBundle.socket.onopen?.();
		socketBundle.socket.onmessage?.({
			data: JSON.stringify({ setupComplete: true }),
		});
		await startPromise;

		recorder.setLevel(0.55);
		expect(module.getAudioLevel()).toBeCloseTo(0.55);

		await module.stopListening();
		expect(module.getAudioLevel()).toBe(0);
	});
});
