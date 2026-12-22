/// <reference path="./types.d.ts" />
import { deepStrictEqual, strictEqual } from 'node:assert';
import type { SupabaseClient } from '@supabase/supabase-js';
import { listLauncherPersonalities } from './concierge.ts';

function mockSupabase(rows: Record<string, unknown>[]): SupabaseClient {
    return {
        from: () => ({
            select: () => ({
                or: () => ({
                    order: () => Promise.resolve({ data: rows, error: null }),
                }),
            }),
        }),
    } as unknown as SupabaseClient;
}

Deno.test('listLauncherPersonalities filters hidden rows and preserves icon/avatar metadata', async () => {
    const db = mockSupabase([
        {
            personality_id: 'id-elato',
            key: 'elato_default',
            title: 'Elato',
            subtitle: 'Default',
            short_description: 'Default',
            is_story: false,
            oai_voice: 'Zephyr',
            provider: 'gemini',
            image_url: null,
            app_icon_url: null,
            avatar_bundle_url: null,
            avatar_version: 1,
            launcher_visible: false,
        },
        {
            personality_id: 'id-elsa',
            key: 'elsa',
            title: "Elsa's Frozen Mystery",
            subtitle: 'Winter adventure',
            short_description: 'Ice magic',
            is_story: true,
            oai_voice: 'Kore',
            provider: 'gemini',
            image_url: null,
            app_icon_url: 'https://example.supabase.co/storage/v1/object/public/personality-assets/elsa/app_icon.png',
            avatar_bundle_url: 'https://example.supabase.co/storage/v1/object/public/personality-assets/elsa/avatar_android_320.zip',
            avatar_version: 2,
            launcher_visible: true,
        },
        {
            personality_id: 'id-santa',
            key: 'santa',
            title: 'Santa',
            subtitle: 'Dein Weihnachtsmann',
            short_description: 'Warm und fröhlich',
            is_story: false,
            oai_voice: 'de-de-storyteller-8',
            provider: 'gemini',
            image_url: null,
            app_icon_url: 'https://example.supabase.co/storage/v1/object/public/personality-assets/santa/app_icon.png',
            avatar_bundle_url: 'https://example.supabase.co/storage/v1/object/public/personality-assets/santa/avatar_android_320.zip',
            avatar_version: 1,
            launcher_visible: true,
        },
    ]);

    const items = await listLauncherPersonalities(db, null);
    deepStrictEqual(items.map((i) => i.key), ['elsa', 'santa']);
    strictEqual(items[0].avatar_version, 2);
    strictEqual(items[1].oai_voice, 'de-de-storyteller-8');
    strictEqual(items[1].launcher_visible, true);
});
