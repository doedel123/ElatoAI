/// <reference path="./types.d.ts" />
import { ok, strictEqual } from 'node:assert';
import { Buffer } from 'node:buffer';
import { Image } from 'imagescript';

Deno.env.set('SUPABASE_URL', 'http://127.0.0.1:54321');
Deno.env.set('SUPABASE_KEY', 'test-key');
Deno.env.delete('IMAGE_TARGET_SIZE');
Deno.env.delete('IMAGE_ASPECT_RATIO');
Deno.env.delete('IMAGE_SIZE');

const { IMAGE_GEN_CONFIG, toDeviceJpeg } = await import('./image_gen.ts');

Deno.test('image_gen defaults target fixed 480x800 portrait display and portrait prompts', () => {
    strictEqual(IMAGE_GEN_CONFIG.targetSize, '480x800');
    strictEqual(IMAGE_GEN_CONFIG.aspectRatio, '9:16');
    strictEqual(IMAGE_GEN_CONFIG.size, '1024x1536');
    ok(IMAGE_GEN_CONFIG.style.toLowerCase().includes('vertical portrait'));
});

Deno.test('toDeviceJpeg cover-crops portrait 9:16 source cleanly to exact 480x800 JPEG', async () => {
    // 9:16 portrait source (540x960)
    const src = new Image(540, 960);
    src.fill(0x224488ff);
    const pngBytes = await src.encode();

    const out = await toDeviceJpeg(pngBytes, 540, 960);
    strictEqual(out.width, 480);
    strictEqual(out.height, 800);

    const decoded = await Image.decode(Buffer.from(out.jpegBase64, 'base64'));
    strictEqual(decoded.width, 480);
    strictEqual(decoded.height, 800);
});
