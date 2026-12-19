/// <reference path="./types.d.ts" />

import * as jose from "https://deno.land/x/jose@v5.9.6/index.ts";
import { getUserByEmail } from "./supabase.ts";
import { SupabaseClient } from "@supabase/supabase-js";
import crypto from "node:crypto";
import { Buffer } from "node:buffer";
import { Decoder, Encoder } from "@evan/opus";

type OpusSampleRate = 8000 | 12000 | 16000 | 24000 | 48000;
type OpusFrameDuration = 5 | 10 | 20 | 40 | 60 | 80 | 2.5 | 100 | 120;

export const defaultVolume = 50;

export const defaultGeminiVoice = "Sadachbia";
export const defaultOpenAIVoice = "ash";
export const defaultGrokVoice = "Ara";

// Define your audio parameters
export const SAMPLE_RATE = 24000; // For example, 24000 Hz
const CHANNELS = 1; // Mono (set to 2 if you have stereo)
const FRAME_DURATION = 120; // Frame length in ms
const BYTES_PER_SAMPLE = 2; // 16-bit PCM: 2 bytes per sample
const FRAME_SIZE = (SAMPLE_RATE * FRAME_DURATION / 1000) * CHANNELS *
    BYTES_PER_SAMPLE; // 960 bytes for 24000 Hz mono 16-bit

export interface OpusAudioOptions {
    sampleRate?: number;
    frameDurationMs?: number;
    bitrate?: number;
    application?: "voip" | "audio";
}

export function createOpusEncoder(opts: OpusAudioOptions = {}) {
    const sampleRate = (opts.sampleRate ?? SAMPLE_RATE) as OpusSampleRate;
    const frameDurationMs = (opts.frameDurationMs ?? FRAME_DURATION) as OpusFrameDuration;
    const enc = new Encoder({
        channels: CHANNELS,
        sample_rate: sampleRate,
        application: opts.application ?? "voip",
    });

    enc.expert_frame_duration = frameDurationMs;
    enc.bitrate = opts.bitrate ?? 24000;
    return enc;
}

export function createOpusPacketizer(
    sendPacket: (packet: Uint8Array) => void,
    opts: OpusAudioOptions = {},
) {
    const enc = createOpusEncoder(opts);
    const sampleRate = opts.sampleRate ?? SAMPLE_RATE;
    const frameDurationMs = opts.frameDurationMs ?? FRAME_DURATION;
    // Bytes per Opus frame for this encoder's rate/duration (16-bit mono PCM).
    const frameSize = (sampleRate * frameDurationMs / 1000) * CHANNELS *
        BYTES_PER_SAMPLE;
    let pending = Buffer.alloc(0);
    let closed = false;

    const push = (pcm: Uint8Array) => {
        if (closed) return;
        if (!pcm || pcm.length === 0) return;

        pending = Buffer.concat([pending, Buffer.from(pcm)]);

        while (pending.length >= frameSize) {
            const frame = pending.subarray(0, frameSize);
            pending = pending.subarray(frameSize);
            try {
                const packet = enc.encode(frame);
                sendPacket(packet);
            } catch (err) {
                console.error("Opus encode failed:", err);
            }
        }
    };

    const flush = (padFinalFrame = false) => {
        if (closed) return;
        if (pending.length === 0) return;

        if (!padFinalFrame) {
            pending = Buffer.alloc(0);
            return;
        }

        const padded = Buffer.alloc(frameSize);
        pending.copy(padded, 0, 0, pending.length);
        pending = Buffer.alloc(0);

        try {
            const packet = enc.encode(padded);
            sendPacket(packet);
        } catch (err) {
            console.error("Opus encode failed:", err);
        }
    };

    const reset = () => {
        pending = Buffer.alloc(0);
    };

    const close = () => {
        closed = true;
        pending = Buffer.alloc(0);
    };

    const bufferedBytes = () => pending.length;

    return { push, flush, reset, close, bufferedBytes };
}

/**
 * Slices raw 16-bit LE mono PCM into fixed-duration frames without Opus
 * compression. Used for lossless 24 kHz downlink streaming to Android clients.
 */
export function createPcmPacketizer(
    sendPacket: (packet: Uint8Array) => void,
    opts: { sampleRate?: number; frameDurationMs?: number; channels?: number } = {},
) {
    const sampleRate = opts.sampleRate ?? SAMPLE_RATE;
    const frameDurationMs = opts.frameDurationMs ?? 60;
    const channels = opts.channels ?? CHANNELS;
    const frameSize = (sampleRate * frameDurationMs / 1000) * channels * BYTES_PER_SAMPLE;
    let pending = Buffer.alloc(0);
    let closed = false;

    const push = (pcm: Uint8Array) => {
        if (closed || !pcm || pcm.length === 0) return;
        pending = Buffer.concat([pending, Buffer.from(pcm)]);
        while (pending.length >= frameSize) {
            const frame = new Uint8Array(pending.subarray(0, frameSize));
            pending = pending.subarray(frameSize);
            sendPacket(frame);
        }
    };

    const flush = (padFinalFrame = false) => {
        if (closed || pending.length === 0) return;
        if (!padFinalFrame) {
            pending = Buffer.alloc(0);
            return;
        }
        const padded = new Uint8Array(frameSize);
        padded.set(pending.subarray(0, Math.min(pending.length, frameSize)));
        pending = Buffer.alloc(0);
        sendPacket(padded);
    };

    const reset = () => {
        pending = Buffer.alloc(0);
    };

    const close = () => {
        closed = true;
        pending = Buffer.alloc(0);
    };

    const bufferedBytes = () => pending.length;

    return { push, flush, reset, close, bufferedBytes };
}

export function createOpusDecoder(opts: { sampleRate?: number; channels?: 1 | 2 } = {}) {
    return new Decoder({
        channels: opts.channels ?? CHANNELS as 1 | 2,
        sample_rate: (opts.sampleRate ?? 16000) as OpusSampleRate,
    });
}

/**
 * Linear-interpolating resampler for 16-bit mono PCM. Used to convert the
 * XIAOZHI device's 16kHz uplink audio to the 24kHz our providers expect.
 */
export function resamplePcm16Mono(
    inputBytes: Uint8Array,
    fromRate: number,
    toRate: number,
): Buffer {
    const input = Buffer.isBuffer(inputBytes)
        ? inputBytes
        : Buffer.from(inputBytes);
    if (fromRate === toRate || input.length === 0) {
        return input;
    }
    const inputSamples = input.length / 2;
    const outputSamples = Math.max(
        1,
        Math.floor((inputSamples * toRate) / fromRate),
    );
    const output = Buffer.alloc(outputSamples * 2);
    for (let i = 0; i < outputSamples; i++) {
        const sourcePos = (i * fromRate) / toRate;
        const leftIndex = Math.floor(sourcePos);
        const rightIndex = Math.min(leftIndex + 1, inputSamples - 1);
        const frac = sourcePos - leftIndex;
        const left = input.readInt16LE(leftIndex * 2);
        const right = input.readInt16LE(rightIndex * 2);
        const sample = Math.round(left + (right - left) * frac);
        output.writeInt16LE(sample, i * 2);
    }
    return output;
}

/**
 * Splits a growing transcript buffer into complete sentences for the XIAOZHI
 * `tts:sentence_start` display. Returns the finished sentences plus the trailing
 * incomplete remainder, which the caller keeps and re-feeds on the next delta.
 */
export function extractSentences(
    buffer: string,
): { sentences: string[]; rest: string } {
    const sentences: string[] = [];
    const regex = /[^.!?…\n]*[.!?…\n]+/g;
    let lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(buffer)) !== null) {
        const sentence = match[0].trim();
        if (sentence) sentences.push(sentence);
        lastIndex = regex.lastIndex;
    }
    return { sentences, rest: buffer.slice(lastIndex) };
}

// Legacy encoder for backwards compatibility during migration
const encoder = new Encoder({
    channels: CHANNELS,
    sample_rate: SAMPLE_RATE,
    application: "voip",
});

encoder.expert_frame_duration = FRAME_DURATION;
encoder.bitrate = 24000;

export const openaiApiKey = Deno.env.get("OPENAI_API_KEY");
export const geminiApiKey = Deno.env.get("GEMINI_API_KEY");
export const elevenLabsApiKey = Deno.env.get("ELEVENLABS_API_KEY");
export const humeApiKey = Deno.env.get('HUME_API_KEY');
export const xaiApiKey = Deno.env.get('XAI_API_KEY') ?? Deno.env.get('GROK_API_KEY');

export { encoder, FRAME_SIZE };

export const isDev = Deno.env.get("DEV_MODE") === "True";

export const authenticateUser = async (
    supabaseClient: SupabaseClient,
    authToken: string,
): Promise<IUser> => {
    try {
        const jwtSecret = Deno.env.get("JWT_SECRET_KEY");

        if (!jwtSecret) throw new Error("JWT_SECRET_KEY not configured");

        const secretBytes = new TextEncoder().encode(jwtSecret);
        const payload = await jose.jwtVerify(authToken, secretBytes);

        const { payload: { email, user_metadata } } = payload;
        const user = await getUserByEmail(supabaseClient, email as string);

        const nfcId = (user_metadata as Record<string, any> | undefined)?.nfc_id;
        if (nfcId) {
            const { data, error } = await supabaseClient
                .from("nfc_tags")
                .select("personality:personalities(*)")
                .eq("nfc_id", nfcId)
                .maybeSingle();

            if (!error && data?.personality) {
                const personality = (Array.isArray(data.personality)
                    ? data.personality[0]
                    : data.personality) as unknown as IPersonality;
                user.personality = personality;
                user.personality_id = personality.personality_id;
            } else if (error) {
                console.warn(`Failed to fetch personality for NFC ID ${nfcId}:`, error.message);
            }
        }

        return user;
    } catch (error: any) {
        throw new Error(error.message || "Failed to authenticate user");
    }
};

/**
 * Decrypts an encrypted secret with the same master encryption key.
 * @param encryptedData - base64 string from the database
 * @param iv - base64 IV from the database
 * @param masterKey - 32-byte string or buffer
 * @returns the original plaintext secret
 */
export function decryptSecret(
    encryptedData: string,
    iv: string,
    masterKey: string,
) {
    // Decode the base64 master key
    const decodedKey = Buffer.from(masterKey, "base64");
    if (decodedKey.length !== 32) {
        throw new Error(
            "ENCRYPTION_KEY must be 32 bytes when decoded from base64.",
        );
    }

    const decipher = crypto.createDecipheriv(
        "aes-256-cbc",
        decodedKey, // Use the decoded key instead of raw masterKey
        Buffer.from(iv, "base64"),
    );

    let decrypted = decipher.update(encryptedData, "base64", "utf8");
    decrypted += decipher.final("utf8");
    return decrypted;
}


export function boostLimitPCM16LEInPlace(
    pcmBytes: Uint8Array,      // Buffer is fine (subclass of Uint8Array)
    gainDb = 6.0,
    ceiling = 0.89,            // ≈ −1 dBFS
): void {
    const dv = new DataView(pcmBytes.buffer, pcmBytes.byteOffset, pcmBytes.byteLength);
    const g = Math.pow(10, gainDb / 20);

    // Pass 1: measure post-gain peak
    let peak = 0;
    for (let i = 0; i < dv.byteLength; i += 2) {
        const s = dv.getInt16(i, true) / 32768; // 16-bit LE → [-1,1]
        const y = s * g;
        const a = Math.abs(y);
        if (a > peak) peak = a;
    }
    const scale = peak > ceiling && peak > 0 ? (ceiling / peak) : 1;

    // Pass 2: apply gain + scale + gentle soft-clip
    for (let i = 0; i < dv.byteLength; i += 2) {
        let y = (dv.getInt16(i, true) / 32768) * g * scale;
        // cubic soft-clip (tanh-ish) for nicer peaks
        const y2 = y * y;
        y = 0.5 * y * (3 - y2);
        if (y > 0.999) y = 0.999;
        if (y < -0.999) y = -0.999;
        dv.setInt16(i, (y * 32767) | 0, true);
    }
}


// Function to downsample PCM audio from 48kHz to 24kHz
export function downsamplePcm(pcmBuffer: Buffer, fromRate: number, toRate: number): Buffer {
    if (fromRate === toRate) {
        return pcmBuffer;
    }

    const ratio = fromRate / toRate;
    const inputSamples = pcmBuffer.length / 2; // 16-bit = 2 bytes per sample
    const outputSamples = Math.floor(inputSamples / ratio);
    const outputBuffer = Buffer.alloc(outputSamples * 2);

    for (let i = 0; i < outputSamples; i++) {
        const sourceIndex = Math.floor(i * ratio) * 2;
        const sample = pcmBuffer.readInt16LE(sourceIndex);
        outputBuffer.writeInt16LE(sample, i * 2);
    }

    return outputBuffer;
}


// Function to extract PCM data from WAV file
export function extractPcmFromWav(wavBuffer: Buffer): Buffer | null {
    try {
        // Check minimum WAV header size
        if (wavBuffer.length < 44) {
            console.error('WAV file too small');
            return null;
        }

        // Verify RIFF header
        const riffHeader = wavBuffer.subarray(0, 4).toString('ascii');
        if (riffHeader !== 'RIFF') {
            console.error('Not a RIFF file');
            return null;
        }

        // Verify WAVE format
        const waveHeader = wavBuffer.subarray(8, 12).toString('ascii');
        if (waveHeader !== 'WAVE') {
            console.error('Not a WAVE file');
            return null;
        }

        // Find the data chunk
        let offset = 12;
        while (offset < wavBuffer.length - 8) {
            const chunkId = wavBuffer.subarray(offset, offset + 4).toString('ascii');
            const chunkSize = wavBuffer.readUInt32LE(offset + 4);

            if (chunkId === 'data') {
                // Found data chunk, extract PCM data
                const pcmData = wavBuffer.subarray(offset + 8, offset + 8 + chunkSize);
                return pcmData;
            }

            // Move to next chunk
            offset += 8 + chunkSize;
        }

        console.error('No data chunk found in WAV file');
        return null;
    } catch (error) {
        console.error('Error extracting PCM from WAV:', error);
        return null;
    }
}