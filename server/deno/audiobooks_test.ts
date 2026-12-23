/// <reference path="./types.d.ts" />
import { deepStrictEqual, strictEqual } from "node:assert";
import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";
import { listAudiobooks } from "./audiobooks.ts";

function mockSupabase(rows: Record<string, unknown>[]): SupabaseClient {
    return {
        from: () => ({
            select: () => ({
                eq: () => ({
                    or: () => ({
                        order: () => Promise.resolve({ data: rows, error: null }),
                    }),
                }),
            }),
        }),
    } as unknown as SupabaseClient;
}

Deno.test("listAudiobooks sorts pages by page_index and derives duration_ms when header is zero", async () => {
    const db = mockSupabase([
        {
            id: "book-1",
            slug: "luna-die-wolkeneule",
            title: "Luna, die kleine Wolkeneule",
            subtitle: "Zum Einschlafen",
            description: "Sanfte Geschichte",
            cover_url: "https://example.supabase.co/storage/v1/object/public/audiobook-assets/luna/cover.jpg",
            narrator_name: "Lana Weiss",
            narrator_voice_id: "rAmra0SCIYOxYmRNDSm3",
            language: "de",
            category: "bedtime",
            age_min: 3,
            age_max: 7,
            duration_ms: 0,
            page_count: 0,
            version: 1,
            source_type: "curated",
            published: true,
            sort_order: 20,
            audiobook_pages: [
                {
                    id: "p2",
                    page_index: 1,
                    text: "Seite zwei",
                    image_url: "https://example.supabase.co/p2.jpg",
                    audio_url: "https://example.supabase.co/p2.m4a",
                    duration_ms: 18500,
                },
                {
                    id: "p1",
                    page_index: 0,
                    text: "Seite eins",
                    image_url: "https://example.supabase.co/p1.jpg",
                    audio_url: "https://example.supabase.co/p1.m4a",
                    duration_ms: 15000,
                },
            ],
        },
        {
            id: "book-hidden",
            slug: "draft-story",
            title: "Entwurf",
            cover_url: "https://example.supabase.co/draft.jpg",
            published: false,
            audiobook_pages: [],
        },
    ]);

    const items = await listAudiobooks(db, null);
    strictEqual(items.length, 1);
    strictEqual(items[0].slug, "luna-die-wolkeneule");
    strictEqual(items[0].page_count, 2);
    strictEqual(items[0].duration_ms, 33500);
    deepStrictEqual(items[0].pages.map((p) => p.page_index), [0, 1]);
    deepStrictEqual(items[0].pages.map((p) => p.text), ["Seite eins", "Seite zwei"]);
});
