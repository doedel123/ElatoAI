import { assertEquals, assertExists } from "jsr:@std/assert";
import { createOpusEncoder, createPcmPacketizer } from "./utils.ts";
import { XiaozhiWebSocketAdapter } from "./xiaozhi.ts";

class FakeSocket {
    readyState = WebSocket.OPEN;
    binaryType = "arraybuffer";
    sent: Array<string | Uint8Array> = [];
    onmessage: ((event: { data: unknown }) => void) | null = null;
    onerror: ((event: unknown) => void) | null = null;
    onclose: ((event: { code: number; reason: string }) => void) | null = null;

    send(data: string | Uint8Array) {
        this.sent.push(data);
    }

    close(code = 1000, reason = "") {
        this.readyState = WebSocket.CLOSED;
        this.onclose?.({ code, reason });
    }

    emitText(obj: Record<string, unknown>) {
        this.onmessage?.({ data: JSON.stringify(obj) });
    }

    emitBinary(bytes: Uint8Array) {
        this.onmessage?.({ data: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) });
    }
}

Deno.test("XiaozhiWebSocketAdapter negotiates lossless PCM16 and passes 16 kHz uplink untouched", () => {
    const fake = new FakeSocket();
    const adapter = new XiaozhiWebSocketAdapter(fake as unknown as WebSocket, {
        uplinkSampleRate: 16000,
        audioFormat: "pcm",
    });

    const received: Uint8Array[] = [];
    adapter.on("message", (data, isBinary) => {
        if (isBinary) received.push(new Uint8Array(data));
    });

    fake.emitText({
        type: "hello",
        version: 1,
        transport: "websocket",
        features: { mcp: false },
        audio_params: { format: "pcm", sample_rate: 16000, channels: 1, frame_duration: 60 },
    });

    assertEquals(adapter.audioFormat, "pcm");
    const helloReply = JSON.parse(fake.sent[0] as string);
    assertEquals(helloReply.type, "hello");
    assertEquals(helloReply.audio_params.format, "pcm");
    assertEquals(helloReply.audio_params.sample_rate, 24000);
    assertEquals(helloReply.audio_params.frame_duration, 60);

    fake.emitText({ type: "listen", state: "start", mode: "auto" });

    // Send an exact 60 ms 16 kHz PCM16 frame (1920 bytes) and verify bit-exact passthrough
    const pcmFrame = new Uint8Array(1920);
    for (let i = 0; i < pcmFrame.length; i++) pcmFrame[i] = i & 0xff;
    fake.emitBinary(pcmFrame);

    assertEquals(received.length, 1);
    assertEquals(received[0], pcmFrame);
    adapter.close();
});

Deno.test("XiaozhiWebSocketAdapter sends show_image immediately during speech when IMAGE_DELAY_MS=0", () => {
    const fake = new FakeSocket();
    const adapter = new XiaozhiWebSocketAdapter(fake as unknown as WebSocket, {
        uplinkSampleRate: 16000,
        audioFormat: "pcm",
    });

    // Begin speaking utterance
    adapter.send(JSON.stringify({ type: "server", msg: "RESPONSE.CREATED" }));
    adapter.send(new Uint8Array(2880));

    adapter.sendImage("ZmFrZWpwZWc=", 320, 240, 5000);

    const imageMsg = fake.sent.find(
        (m) => typeof m === "string" && m.includes('"show_image"'),
    ) as string | undefined;
    assertExists(imageMsg);
    const parsed = JSON.parse(imageMsg);
    assertEquals(parsed.payload.action, "show_image");
    assertEquals(parsed.payload.data, "ZmFrZWpwZWc=");
    adapter.close();
});

Deno.test("createPcmPacketizer slices 24 kHz 60 ms frames (2880 bytes) and Opus 64kbps audio encoder works", () => {
    const frames: Uint8Array[] = [];
    const packetizer = createPcmPacketizer((frame) => frames.push(frame), {
        sampleRate: 24000,
        frameDurationMs: 60,
    });

    // Push 1.5 frames (4320 bytes)
    packetizer.push(new Uint8Array(4320));
    assertEquals(frames.length, 1);
    assertEquals(frames[0].length, 2880);
    assertEquals(packetizer.bufferedBytes(), 1440);

    // Flush padded final frame
    packetizer.flush(true);
    assertEquals(frames.length, 2);
    assertEquals(frames[1].length, 2880);

    // Verify 64 kbps audio-mode Opus encoder encodes the 60 ms frame cleanly
    const enc = createOpusEncoder({
        sampleRate: 24000,
        frameDurationMs: 60,
        bitrate: 64000,
        application: "audio",
    });
    const encoded = enc.encode(frames[0]);
    assertEquals(encoded.length > 0, true);
});

Deno.test("XiaozhiWebSocketAdapter closes silently idle session with idle_timeout", async () => {
    const fake = new FakeSocket();
    const closedEvents: Array<{ code: number; reason: string }> = [];
    const adapter = new XiaozhiWebSocketAdapter(fake as unknown as WebSocket, {
        uplinkSampleRate: 16000,
        audioFormat: "pcm",
        idleTimeoutMs: 50,
    });
    adapter.on("close", (code: number, reason: string) => {
        closedEvents.push({ code, reason });
    });

    await new Promise((r) => setTimeout(r, 90));

    assertEquals(fake.readyState, WebSocket.CLOSED);
    assertEquals(closedEvents.length, 1);
    assertEquals(closedEvents[0], { code: 1000, reason: "idle_timeout" });
});

Deno.test("XiaozhiWebSocketAdapter resets idle timer on STT and pauses while speaking", async () => {
    const fake = new FakeSocket();
    const adapter = new XiaozhiWebSocketAdapter(fake as unknown as WebSocket, {
        uplinkSampleRate: 16000,
        audioFormat: "pcm",
        idleTimeoutMs: 80,
    });

    // Reset via STT before timeout expires
    await new Promise((r) => setTimeout(r, 45));
    assertEquals(fake.readyState, WebSocket.OPEN);
    adapter.send(JSON.stringify({ type: "server", msg: "STT", text: "Hallo Santa" }));

    // Still open past original 80ms deadline
    await new Promise((r) => setTimeout(r, 50));
    assertEquals(fake.readyState, WebSocket.OPEN);

    // Entering speaking pauses the idle timer indefinitely until utterance ends
    adapter.send(JSON.stringify({ type: "server", msg: "RESPONSE.CREATED" }));
    adapter.send(new Uint8Array(2880));
    await new Promise((r) => setTimeout(r, 110));
    assertEquals(fake.readyState, WebSocket.OPEN);

    adapter.close();
});
