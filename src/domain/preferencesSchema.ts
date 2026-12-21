import type { MaxResolutionCap } from './capabilities';

export type { MaxResolutionCap } from './capabilities';

export type AmbientFeedSource =
    'branded' | 'favorites' | 'latest' | 'random' | 'resume';

export type BufferProfile = 'balanced' | 'fast' | 'stable';

export type LoaderStyleId =
    | 'dual-relay'
    | 'dual-swap'
    | 'pulse-tn'
    | 'ring-nord'
    | 'shimmer-dual'
    | 'shimmer-nord';

export type LyricsFontSize = 'large' | 'normal';

export type PauseHudStyle = 'minimal' | 'rich';

export type SubtitleEdgePref =
    'depressed' | 'dropshadow' | 'none' | 'raised' | 'uniform';

export type SubtitleFontSizePref =
    'extralarge' | 'large' | 'normal' | 'small' | 'smaller';

export type SubtitleOverrideMode = 'follow' | 'override';

export type TvThemeId = 'cinema' | 'jellyfin' | 'nord' | 'oled';

export type UiScaleId = 'compact' | 'large' | 'standard';

export interface CuratedAccentPreset {
    readonly hex: string;
    readonly id: string;
    readonly label: string;
}

export const CURATED_ACCENT_PRESETS: readonly CuratedAccentPreset[] =
    Object.freeze([
        Object.freeze({
            hex: '#88C0D0',
            id: 'nord-frost',
            label: 'Nord Frost'
        }),
        Object.freeze({
            hex: '#00A4DC',
            id: 'jellyfin-cyan',
            label: 'Jellyfin Cyan'
        }),
        Object.freeze({
            hex: '#D08770',
            id: 'aurora-amber',
            label: 'Aurora Amber'
        }),
        Object.freeze({
            hex: '#A3BE8C',
            id: 'aurora-green',
            label: 'Aurora Green'
        }),
        Object.freeze({
            hex: '#B48EAD',
            id: 'aurora-purple',
            label: 'Aurora Purple'
        }),
        Object.freeze({
            hex: '#BF616A',
            id: 'aurora-rose',
            label: 'Aurora Rose'
        })
    ]);

export const AMBIENT_FEED_SOURCES: readonly AmbientFeedSource[] = Object.freeze(
    ['branded', 'favorites', 'latest', 'random', 'resume']
);

export const AMBIENT_ROTATION_SECS: readonly number[] = Object.freeze([
    15, 30, 60
]);

export const BUFFER_PROFILES: readonly BufferProfile[] = Object.freeze([
    'balanced',
    'fast',
    'stable'
]);

export const CODEC_BADGE_DURATION_SECS: readonly number[] = Object.freeze([
    0, 3, 5, 8
]);

export const LOADER_STYLE_IDS: readonly LoaderStyleId[] = Object.freeze([
    'shimmer-nord',
    'shimmer-dual',
    'ring-nord',
    'pulse-tn',
    'dual-relay',
    'dual-swap'
]);

export const LYRICS_FONT_SIZES: readonly LyricsFontSize[] = Object.freeze([
    'large',
    'normal'
]);

export const MAX_RESOLUTION_CAPS: readonly MaxResolutionCap[] = Object.freeze([
    '1080p',
    '4k',
    'auto'
]);

export const PAUSE_HUD_STYLES: readonly PauseHudStyle[] = Object.freeze([
    'minimal',
    'rich'
]);

export const SUBTITLE_BG_OPACITIES: readonly number[] = Object.freeze([
    0, 40, 75
]);

export const SUBTITLE_EDGE_PREFS: readonly SubtitleEdgePref[] = Object.freeze([
    'depressed',
    'dropshadow',
    'none',
    'raised',
    'uniform'
]);

export const SUBTITLE_FONT_SIZE_PREFS: readonly SubtitleFontSizePref[] =
    Object.freeze(['extralarge', 'large', 'normal', 'small', 'smaller']);

export const SUBTITLE_OVERRIDE_MODES: readonly SubtitleOverrideMode[] =
    Object.freeze(['follow', 'override']);

export const TV_THEME_IDS: readonly TvThemeId[] = Object.freeze([
    'cinema',
    'jellyfin',
    'nord',
    'oled'
]);

export const UI_SCALE_IDS: readonly UiScaleId[] = Object.freeze([
    'compact',
    'large',
    'standard'
]);

export const UP_NEXT_WINDOW_SECS: readonly number[] = Object.freeze([
    15, 30, 45
]);

export interface ReceiverPreferences {
    readonly ambientClock24h: boolean;
    readonly ambientFeedSource: AmbientFeedSource;
    readonly ambientMinimalMode: boolean;
    readonly ambientRotationSec: number;
    readonly autoPlayNext: boolean;
    readonly autoSkipIntro: boolean;
    readonly autoSkipOutro: boolean;
    readonly autoSkipRecap: boolean;
    readonly bufferProfile: BufferProfile;
    readonly codecBadgeDurationSec: number;
    readonly customAccentHex: string;
    readonly disableDolbyVision: boolean;
    readonly disableHevc: boolean;
    readonly enableAssSubtitles: boolean;
    readonly enableCinemaIntros: boolean;
    readonly enableClientSubtitles: boolean;
    readonly enableHdr: boolean;
    readonly enablePgsSubtitles: boolean;
    readonly enableSurroundSound: boolean;
    readonly forceStereoDownmix: boolean;
    readonly loaderStyle: LoaderStyleId;
    readonly lyricsFontSize: LyricsFontSize;
    readonly maxBitrateCap: number | null;
    readonly maxResolutionCap: MaxResolutionCap;
    readonly pauseDimDelaySec: number;
    readonly pauseHudStyle: PauseHudStyle;
    readonly photoKenBurns: boolean;
    readonly photoSlideshowSec: number;
    readonly showAmbientDate: boolean;
    readonly showAmbientFanart: boolean;
    readonly showCodecBadges: boolean;
    readonly showMusicVisualizer: boolean;
    readonly showOsdToasts: boolean;
    readonly showStatsOverlay: boolean;
    readonly showUpNext: boolean;
    readonly subtitleBgOpacity: number;
    readonly subtitleEdgeStyle: SubtitleEdgePref;
    readonly subtitleFontSize: SubtitleFontSizePref;
    readonly subtitleHdrDimming: boolean;
    readonly subtitleOverrideMode: SubtitleOverrideMode;
    readonly subtitleTextColor: string;
    readonly subtitleVerticalOffset: number;
    readonly tvTheme: TvThemeId;
    readonly uiScale: UiScaleId;
    readonly upNextWindowSec: number;
}

export type DeviceProfileMap = Readonly<
    Record<string, Partial<ReceiverPreferences>>
>;

export const RECEIVER_PREFERENCES_CLIENT = 'tinkernorth-cast';
export const RECEIVER_PREFERENCES_ID = 'usersettings';
export const DEVICE_PROFILES_PREF_KEY = 'deviceProfiles';
export const MAX_DEVICE_PROFILES = 12;
export const MAX_DEVICE_PROFILES_JSON_LENGTH = 32_768;
export const MAX_DEVICE_PROFILE_ENTRIES_SCANNED = 64;

export const DEFAULT_RECEIVER_PREFERENCES: ReceiverPreferences = Object.freeze({
    ambientClock24h: false,
    ambientFeedSource: 'resume',
    ambientMinimalMode: false,
    ambientRotationSec: 30,
    autoPlayNext: true,
    autoSkipIntro: true,
    autoSkipOutro: false,
    autoSkipRecap: false,
    bufferProfile: 'balanced',
    codecBadgeDurationSec: 5,
    customAccentHex: '',
    disableDolbyVision: false,
    disableHevc: false,
    enableAssSubtitles: true,
    enableCinemaIntros: false,
    enableClientSubtitles: true,
    enableHdr: true,
    enablePgsSubtitles: true,
    enableSurroundSound: true,
    forceStereoDownmix: false,
    loaderStyle: 'shimmer-nord',
    lyricsFontSize: 'normal',
    maxBitrateCap: null,
    maxResolutionCap: 'auto',
    pauseDimDelaySec: 120,
    pauseHudStyle: 'rich',
    photoKenBurns: true,
    photoSlideshowSec: 8,
    showAmbientDate: false,
    showAmbientFanart: true,
    showCodecBadges: true,
    showMusicVisualizer: true,
    showOsdToasts: true,
    showStatsOverlay: false,
    showUpNext: true,
    subtitleBgOpacity: 0,
    subtitleEdgeStyle: 'dropshadow',
    subtitleFontSize: 'normal',
    subtitleHdrDimming: true,
    subtitleOverrideMode: 'follow',
    subtitleTextColor: '#FFFFFF',
    subtitleVerticalOffset: 0,
    tvTheme: 'nord',
    uiScale: 'standard',
    upNextWindowSec: 30
});
