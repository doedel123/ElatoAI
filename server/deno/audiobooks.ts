/// <reference path="./types.d.ts" />

import type { SupabaseClient } from "jsr:@supabase/supabase-js@2";

export interface AudiobookPageItem {
    id: string;
    page_index: number;
    text: string;
    image_url: string;
    audio_url: string;
    duration_ms: number;
}

export interface AudiobookCatalogItem {
    id: string;
    slug: string;
    title: string;
    subtitle: string;
    description: string;
    cover_url: string;
    narrator_name: string;
    narrator_voice_id: string;
    language: string;
    category: string;
    age_min: number;
    age_max: number;
    duration_ms: number;
    page_count: number;
    version: number;
    source_type: string;
    pages: AudiobookPageItem[];
}

interface RawAudiobookRow {
    id: string;
    slug: string;
    title: string;
    subtitle?: string | null;
    description?: string | null;
    cover_url: string;
    narrator_name?: string | null;
    narrator_voice_id?: string | null;
    language?: string | null;
    category?: string | null;
    age_min?: number | null;
    age_max?: number | null;
    duration_ms?: number | null;
    page_count?: number | null;
    version?: number | null;
    source_type?: string | null;
    published?: boolean | null;
    sort_order?: number | null;
    audiobook_pages?: Array<{
        id: string;
        page_index: number;
        text?: string | null;
        image_url: string;
        audio_url: string;
        duration_ms?: number | null;
    }> | null;
}

/**
 * List published illustrated audiobooks (public + optionally the device owner's
 * privately generated books) along with their ordered scene pages.
 */
export async function listAudiobooks(
    supabase: SupabaseClient,
    userId: string | null,
): Promise<AudiobookCatalogItem[]> {
    const scopeFilter = userId
        ? `creator_id.is.null,creator_id.eq.${userId}`
        : "creator_id.is.null";

    const { data, error } = await supabase
        .from("audiobooks")
        .select(
            "id, slug, title, subtitle, description, cover_url, narrator_name, narrator_voice_id, " +
                "language, category, age_min, age_max, duration_ms, page_count, version, source_type, " +
                "published, sort_order, " +
                "audiobook_pages(id, page_index, text, image_url, audio_url, duration_ms)",
        )
        .eq("published", true)
        .or(scopeFilter)
        .order("sort_order", { ascending: true });

    if (error) {
        console.warn("listAudiobooks failed:", error.message);
        throw new Error(`listAudiobooks failed: ${error.message}`);
    }

    const rows = (data ?? []) as unknown as RawAudiobookRow[];
    return rows
        .filter((row) => row.published !== false)
        .map((row) => {
            const pages: AudiobookPageItem[] = (row.audiobook_pages ?? [])
                .slice()
                .sort((a, b) => (a.page_index ?? 0) - (b.page_index ?? 0))
                .map((p) => ({
                    id: p.id,
                    page_index: Number(p.page_index ?? 0),
                    text: p.text ?? "",
                    image_url: p.image_url,
                    audio_url: p.audio_url,
                    duration_ms: Number(p.duration_ms ?? 0),
                }));

            const computedDuration = pages.reduce((sum, p) => sum + Math.max(0, p.duration_ms), 0);
            const durationMs = Number(row.duration_ms ?? 0) > 0
                ? Number(row.duration_ms)
                : computedDuration;

            return {
                id: row.id,
                slug: row.slug,
                title: row.title,
                subtitle: row.subtitle ?? "",
                description: row.description ?? "",
                cover_url: row.cover_url,
                narrator_name: row.narrator_name ?? "",
                narrator_voice_id: row.narrator_voice_id ?? "",
                language: row.language ?? "de",
                category: row.category ?? "story",
                age_min: Number(row.age_min ?? 3),
                age_max: Number(row.age_max ?? 8),
                duration_ms: durationMs,
                page_count: pages.length > 0 ? pages.length : Number(row.page_count ?? 0),
                version: Number(row.version ?? 1),
                source_type: row.source_type ?? "curated",
                pages,
            };
        });
}
