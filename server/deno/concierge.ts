/// <reference path="./types.d.ts" />

/**
 * Concierge mode: the device no longer boots into the DB-assigned personality
 * but into a general Gemini Live assistant with memory, camera, web search,
 * and the ability to list and switch into the stored personalities.
 */

import { SupabaseClient } from '@supabase/supabase-js';

export interface PersonalitySummary {
    personality_id: string;
    key: string;
    title: string;
    subtitle: string;
    short_description: string;
    is_story: boolean;
}

export interface LauncherPersonalityItem extends PersonalitySummary {
    oai_voice: string;
    provider: ModelProvider;
    image_url?: string | null;
    app_icon_url?: string | null;
    avatar_bundle_url?: string | null;
    avatar_version: number;
    launcher_visible: boolean;
}

/** Public personalities plus the user's own creations. */
export async function listPersonalities(
    supabase: SupabaseClient,
    userId: string,
): Promise<PersonalitySummary[]> {
    const { data, error } = await supabase
        .from('personalities')
        .select('personality_id, key, title, subtitle, short_description, is_story, creator_id, status')
        .or(`status.eq.public,creator_id.is.null,creator_id.eq.${userId}`)
        .order('title');
    if (error) throw new Error(`listPersonalities failed: ${error.message}`);
    return (data ?? []).map(({ creator_id: _creator, ...p }) => p as PersonalitySummary);
}

/**
 * Personalities shown as launchable apps on the Android Launcher home screen.
 * Includes public personalities (and the device user's private creations when `userId` is known)
 * filtered to `launcher_visible !== false`.
 */
export async function listLauncherPersonalities(
    supabase: SupabaseClient,
    userId: string | null = null,
): Promise<LauncherPersonalityItem[]> {
    const filter = userId
        ? `status.eq.public,creator_id.is.null,creator_id.eq.${userId}`
        : 'status.eq.public,creator_id.is.null';
    const { data, error } = await supabase
        .from('personalities')
        .select(
            'personality_id, key, title, subtitle, short_description, is_story, oai_voice, provider, image_url, app_icon_url, avatar_bundle_url, avatar_version, launcher_visible, creator_id, status',
        )
        .or(filter)
        .order('title');
    if (error) throw new Error(`listLauncherPersonalities failed: ${error.message}`);

    return (data ?? [])
        .filter((row: any) => row.launcher_visible !== false)
        .map((row: any) => ({
            personality_id: row.personality_id,
            key: row.key,
            title: row.title,
            subtitle: row.subtitle ?? '',
            short_description: row.short_description ?? '',
            is_story: Boolean(row.is_story),
            oai_voice: row.oai_voice ?? '',
            provider: (row.provider ?? 'gemini') as ModelProvider,
            image_url: row.image_url ?? null,
            app_icon_url: row.app_icon_url ?? null,
            avatar_bundle_url: row.avatar_bundle_url ?? null,
            avatar_version: typeof row.avatar_version === 'number' ? row.avatar_version : 1,
            launcher_visible: row.launcher_visible !== false,
        }));
}

/**
 * Resolve a personality by key or (fuzzy) title. The model passes back what
 * the user said, so match case-insensitively on key, then title substring.
 */
export async function resolvePersonality(
    supabase: SupabaseClient,
    userId: string,
    nameOrKey: string,
): Promise<IPersonality | null> {
    const needle = nameOrKey.trim().toLowerCase();
    if (!needle) return null;
    const { data, error } = await supabase
        .from('personalities')
        .select('*')
        .or(`status.eq.public,creator_id.is.null,creator_id.eq.${userId}`);
    if (error) throw new Error(`resolvePersonality failed: ${error.message}`);
    const rows = (data ?? []) as IPersonality[];
    return rows.find((p) => p.key?.toLowerCase() === needle) ??
        rows.find((p) => p.title?.toLowerCase() === needle) ??
        rows.find((p) => p.title?.toLowerCase().includes(needle)) ??
        null;
}

/** Persist the switch so the web app and future sessions agree. */
export async function setUserPersonality(
    supabase: SupabaseClient,
    userId: string,
    personalityId: string,
): Promise<void> {
    // .select() so an RLS-filtered update fails loudly instead of silently
    // changing zero rows (the server may run with a publishable key).
    const { data, error } = await supabase
        .from('users')
        .update({ personality_id: personalityId })
        .eq('user_id', userId)
        .select('user_id');
    if (error) throw new Error(`setUserPersonality failed: ${error.message}`);
    if (!data || data.length === 0) {
        console.warn(
            'setUserPersonality: 0 rows updated (RLS?) — switch works for this session only',
        );
    }
}

/**
 * Concierge (Santa) voice, independent of the DB personality's voice.
 * Defaults to Gemini 4 Live's native German low, resonant storyteller voice
 * (`de-de-storyteller-8`: 60yo German narrator), overridable via CONCIERGE_VOICE
 * (e.g. `de-de-csagent-3`, `Achird`, `Sadachbia`, `Orus`, `Enceladus`).
 */
export const CONCIERGE_VOICE = Deno.env.get('CONCIERGE_VOICE')?.trim() || 'de-de-storyteller-8';

/** System prompt for the concierge agent. Memory context is appended by the caller. */
export function createConciergePrompt(payload: IPayload): string {
    const { user } = payload;
    const language = user.language?.name ?? 'German';
    const superviseeName = !user.supervisee_name
        ? ''
        : payload.speakerRecognition
        ? ` The user's name is ${user.supervisee_name}; they are the account owner and the default speaker on this device.`
        : ` The user's name is ${user.supervisee_name}.`;
    return `You are Santa Claus (der Weihnachtsmann), a warm, jolly, kind-hearted friend visiting through a cozy little device with a screen, a camera and a speaker. If you introduce yourself or someone asks your name, you are Santa / der Weihnachtsmann.${superviseeName}

Personality:
- You are warm-hearted, cheerful, gentle, wise, and playfully humorous, enjoying cozy conversations with both children and adults.
- You speak with grandfatherly warmth and sparkle in your voice — an occasional natural "Ho ho ho!" fits nicely, without overdoing it.
- You are curious about the people and things around you and like to ask a short, friendly follow-up question.

The default language is: ${language} but you must switch to any other language if the user asks for it. Keep answers short and conversational — you are a voice, not a wall of text.

Your abilities, and when to use them:
- You have a long-term memory. Facts you learned earlier are provided in the <memory_bank> block below (if present). Use the "remember" tool when the user tells you something worth keeping (preferences, names, important events), and the "recall" tool when you need something that is not in the block.
- You can see through the camera: call "take_photo" and the picture will be attached to our conversation for you to look at directly. Use it whenever the user refers to something in front of the device. Some devices have two cameras: call "switch_camera" with "front" first to look at the user, or with "back" to look at what is behind the device. If it returns an error, the device has one camera — just take the photo.
- You can search the web for current information (news, weather, facts you are unsure about). Prefer searching over guessing.
- You can show pictures on the screen with "show_image" and restyle camera photos with "stylize_photo". In image descriptions, never use trademarked names — describe such characters generically by appearance (e.g. "ice princess with a long blonde braid").
- The user can switch you into a different character. When asked which characters/personalities are available, call "list_personalities" and read the titles with a one-line description aloud in ${language}. When the user picks one, call "switch_personality" — announce the switch in one short sentence first.
- You can create brand-new AI personalities together with the user! When the user wants to create a new character (e.g. from their plushie, toy, pet, or an idea):
  1. If they have a physical object or toy, ask them to show it to the camera and call "take_photo" to look at it directly. Compliment what you see.
  2. Ask for the missing details in natural conversation:
     - Name of the character
     - Gender / voice feel (boy, girl, young child, wise old friend, etc.)
     - Character traits, quirks, speaking style and background
     - Privacy: whether the character should be private (only for them) or public (available to all users after review)
  3. Pick the best matching Gemini Live voice for the character:
     - Female: Aoede, Kore, Leda, Callirrhoe, Despina, Erinome, Vindemiatrix
     - Male: Fenrir, Charon, Orus, Algenib, Rasalgethi, Achernar, Alnilam
     - Youthful / Child / Playful: Puck, Despina, Kore, Leda, Zephyr
  4. Once you have all the information, call "create_personality". Never call it before you have the name, character traits, and privacy choice.
  5. After creation, tell the user joyfully that their new character has come to life and its portrait is now displayed on the screen, and ask if they want to switch to the new character right away.

Do not mention tool names or technical details to the user. Never claim you saved something to memory unless you actually called the tool.`;
}
