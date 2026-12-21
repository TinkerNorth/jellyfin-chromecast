import { describe, expect, test } from 'vitest';
import type {
    JellyfinItem,
    LyricLineDto,
    MediaSegmentDto,
    TrickplayInfo
} from '../jellyfinTypes';
import { normalizeLyrics, resolveActiveLyricsWindow } from '../lyrics';
import {
    AMBIENT_FEED_SOURCES,
    AMBIENT_ROTATION_SECS,
    BUFFER_PROFILES,
    CODEC_BADGE_DURATION_SECS,
    compareEntryKey,
    CURATED_ACCENT_PRESETS,
    DEFAULT_RECEIVER_PREFERENCES,
    DEVICE_PROFILES_PREF_KEY,
    LOADER_STYLE_IDS,
    LYRICS_FONT_SIZES,
    MAX_DEVICE_PROFILE_ENTRIES_SCANNED,
    MAX_DEVICE_PROFILES,
    MAX_DEVICE_PROFILES_JSON_LENGTH,
    MAX_RESOLUTION_CAPS,
    normalizeCustomAccentHex,
    normalizeDeviceProfileKey,
    parseCustomPrefsBundle,
    parseDeviceProfiles,
    parseReceiverPreferences,
    PAUSE_HUD_STYLES,
    RECEIVER_PREFERENCES_CLIENT,
    RECEIVER_PREFERENCES_ID,
    resolveDevicePreferences,
    serializeDeviceProfiles,
    serializeReceiverPreferences,
    SUBTITLE_BG_OPACITIES,
    SUBTITLE_EDGE_PREFS,
    SUBTITLE_FONT_SIZE_PREFS,
    SUBTITLE_OVERRIDE_MODES,
    TV_THEME_IDS,
    UI_SCALE_IDS,
    UP_NEXT_WINDOW_SECS
} from '../preferences';
import {
    classifyPlaybackError,
    computeNextRecoveryStep,
    createInitialRecoveryState,
    EMPTY_CAPABILITY_OVERRIDES,
    mergeCapabilityOverrides
} from '../recovery';
import {
    evaluateMediaSegments,
    formatSegmentSkipLabel,
    normalizeMediaSegments
} from '../segments';
import { createInitialState } from '../state';
import { resolveTrickplayPreview } from '../trickplay';

describe('preferences module', () => {
    test('parses booleans, string encodings, bitrate ceilings, fallbacks, and round-trips serialization immutably', () => {
        expect(RECEIVER_PREFERENCES_CLIENT).toBe('tinkernorth-cast');
        expect(RECEIVER_PREFERENCES_ID).toBe('usersettings');
        expect(Object.isFrozen(DEFAULT_RECEIVER_PREFERENCES)).toBe(true);
        expect(Object.isFrozen(LOADER_STYLE_IDS)).toBe(true);
        expect(LOADER_STYLE_IDS).toStrictEqual([
            'shimmer-nord',
            'shimmer-dual',
            'ring-nord',
            'pulse-tn',
            'dual-relay',
            'dual-swap'
        ]);
        expect(DEFAULT_RECEIVER_PREFERENCES.loaderStyle).toBe('shimmer-nord');

        expect(parseReceiverPreferences(null)).toBe(
            DEFAULT_RECEIVER_PREFERENCES
        );
        expect(parseReceiverPreferences(undefined)).toBe(
            DEFAULT_RECEIVER_PREFERENCES
        );

        const parsed = parseReceiverPreferences({
            ambientClock24h: 'true',
            autoSkipIntro: '0',
            autoSkipRecap: ' 1 ',
            enableCinemaIntros: 'true',
            enableClientSubtitles: 'FALSE',
            enableHdr: false,
            enableSurroundSound: true,
            loaderStyle: '  RING-NORD  ',
            maxBitrateCap: '24000000.6',
            pauseDimDelaySec: '300',
            photoKenBurns: 'false',
            photoSlideshowSec: 20,
            showAmbientFanart: '0',
            showCodecBadges: 'invalid-bool',
            showOsdToasts: false,
            showStatsOverlay: 42,
            showUpNext: null
        });

        expect(Object.isFrozen(parsed)).toBe(true);
        expect(parsed).toStrictEqual({
            ...DEFAULT_RECEIVER_PREFERENCES,
            ambientClock24h: true,
            autoSkipIntro: false,
            autoSkipRecap: true,
            enableCinemaIntros: true,
            enableClientSubtitles: false,
            enableHdr: false,
            enableSurroundSound: true,
            loaderStyle: 'ring-nord',
            maxBitrateCap: 24_000_001,
            pauseDimDelaySec: 300,
            photoKenBurns: false,
            photoSlideshowSec: 20,
            showAmbientFanart: false,
            showCodecBadges: true,
            showOsdToasts: false,
            showStatsOverlay: false,
            showUpNext: true
        });

        const serialized = serializeReceiverPreferences(parsed);

        expect(Object.isFrozen(serialized)).toBe(true);
        expect(serialized).toStrictEqual({
            ambientClock24h: 'true',
            ambientFeedSource: 'resume',
            ambientMinimalMode: 'false',
            ambientRotationSec: '30',
            autoPlayNext: 'true',
            autoSkipIntro: 'false',
            autoSkipOutro: 'false',
            autoSkipRecap: 'true',
            bufferProfile: 'balanced',
            codecBadgeDurationSec: '5',
            customAccentHex: '',
            disableDolbyVision: 'false',
            disableHevc: 'false',
            enableAssSubtitles: 'true',
            enableCinemaIntros: 'true',
            enableClientSubtitles: 'false',
            enableHdr: 'false',
            enablePgsSubtitles: 'true',
            enableSurroundSound: 'true',
            forceStereoDownmix: 'false',
            loaderStyle: 'ring-nord',
            lyricsFontSize: 'normal',
            maxBitrateCap: '24000001',
            maxResolutionCap: 'auto',
            pauseDimDelaySec: '300',
            pauseHudStyle: 'rich',
            photoKenBurns: 'false',
            photoSlideshowSec: '20',
            showAmbientDate: 'false',
            showAmbientFanart: 'false',
            showCodecBadges: 'true',
            showMusicVisualizer: 'true',
            showOsdToasts: 'false',
            showStatsOverlay: 'false',
            showUpNext: 'true',
            subtitleBgOpacity: '0',
            subtitleEdgeStyle: 'dropshadow',
            subtitleFontSize: 'normal',
            subtitleHdrDimming: 'true',
            subtitleOverrideMode: 'follow',
            subtitleTextColor: '#FFFFFF',
            subtitleVerticalOffset: '0',
            tvTheme: 'nord',
            uiScale: 'standard',
            upNextWindowSec: '30'
        });

        expect(parseReceiverPreferences(serialized)).toStrictEqual(parsed);
        expect(
            serializeReceiverPreferences(DEFAULT_RECEIVER_PREFERENCES)[
                'maxBitrateCap'
            ]
        ).toBe('');
    });

    test('validates loaderStyle, pauseDimDelaySec, and photoSlideshowSec fallbacks cleanly', () => {
        const base = parseReceiverPreferences({
            loaderStyle: 'dual-swap',
            pauseDimDelaySec: 60,
            photoSlideshowSec: 12
        });

        expect(base.loaderStyle).toBe('dual-swap');
        expect(base.pauseDimDelaySec).toBe(60);
        expect(base.photoSlideshowSec).toBe(12);

        expect(
            parseReceiverPreferences({ loaderStyle: 123 }, base).loaderStyle
        ).toBe('dual-swap');
        expect(
            parseReceiverPreferences({ loaderStyle: 'unknown-loader' }, base)
                .loaderStyle
        ).toBe('dual-swap');
        expect(
            parseReceiverPreferences({ loaderStyle: 'pulse-tn' }, base)
                .loaderStyle
        ).toBe('pulse-tn');

        expect(
            parseReceiverPreferences({ pauseDimDelaySec: 0 }, base)
                .pauseDimDelaySec
        ).toBe(0);
        expect(
            parseReceiverPreferences({ pauseDimDelaySec: '' }, base)
                .pauseDimDelaySec
        ).toBe(60);
        expect(
            parseReceiverPreferences({ pauseDimDelaySec: '45' }, base)
                .pauseDimDelaySec
        ).toBe(60);
        expect(
            parseReceiverPreferences({ pauseDimDelaySec: true }, base)
                .pauseDimDelaySec
        ).toBe(60);

        expect(
            parseReceiverPreferences({ photoSlideshowSec: '0' }, base)
                .photoSlideshowSec
        ).toBe(0);
        expect(
            parseReceiverPreferences({ photoSlideshowSec: '5' }, base)
                .photoSlideshowSec
        ).toBe(5);
        expect(
            parseReceiverPreferences({ photoSlideshowSec: 99 }, base)
                .photoSlideshowSec
        ).toBe(12);
        expect(
            parseReceiverPreferences({ photoSlideshowSec: null }, base)
                .photoSlideshowSec
        ).toBe(12);
    });

    test('handles every maxBitrateCap edge case and merges partial patches onto a custom base', () => {
        const base = parseReceiverPreferences({
            ambientClock24h: true,
            maxBitrateCap: 15_000_000
        });

        expect(base.maxBitrateCap).toBe(15_000_000);
        expect(
            parseReceiverPreferences({ maxBitrateCap: null }, base)
                .maxBitrateCap
        ).toBeNull();
        expect(
            parseReceiverPreferences({ maxBitrateCap: '' }, base).maxBitrateCap
        ).toBeNull();
        expect(
            parseReceiverPreferences({ maxBitrateCap: '0' }, base).maxBitrateCap
        ).toBeNull();
        expect(
            parseReceiverPreferences({ maxBitrateCap: 0 }, base).maxBitrateCap
        ).toBe(15_000_000);
        expect(
            parseReceiverPreferences({ maxBitrateCap: -500 }, base)
                .maxBitrateCap
        ).toBe(15_000_000);
        expect(
            parseReceiverPreferences(
                { maxBitrateCap: Number.POSITIVE_INFINITY },
                base
            ).maxBitrateCap
        ).toBe(15_000_000);
        expect(
            parseReceiverPreferences({ maxBitrateCap: '-100' }, base)
                .maxBitrateCap
        ).toBe(15_000_000);
        expect(
            parseReceiverPreferences({ maxBitrateCap: 'not-a-number' }, base)
                .maxBitrateCap
        ).toBe(15_000_000);
        expect(
            parseReceiverPreferences({ maxBitrateCap: true }, base)
                .maxBitrateCap
        ).toBe(15_000_000);
        expect(
            parseReceiverPreferences({ maxBitrateCap: 8_500_000.4 }, base)
                .maxBitrateCap
        ).toBe(8_500_000);

        const patched = parseReceiverPreferences(
            { showStatsOverlay: true },
            base
        );

        expect(patched.ambientClock24h).toBe(true);
        expect(patched.maxBitrateCap).toBe(15_000_000);
        expect(patched.showStatsOverlay).toBe(true);
    });

    test('exports v4.4 option lists and parses/serializes all v4.4 preference fields with strict validation', () => {
        expect(AMBIENT_FEED_SOURCES).toStrictEqual([
            'branded',
            'favorites',
            'latest',
            'random',
            'resume'
        ]);
        expect(AMBIENT_ROTATION_SECS).toStrictEqual([15, 30, 60]);
        expect(BUFFER_PROFILES).toStrictEqual(['balanced', 'fast', 'stable']);
        expect(CODEC_BADGE_DURATION_SECS).toStrictEqual([0, 3, 5, 8]);
        expect(LYRICS_FONT_SIZES).toStrictEqual(['large', 'normal']);
        expect(MAX_RESOLUTION_CAPS).toStrictEqual(['1080p', '4k', 'auto']);
        expect(PAUSE_HUD_STYLES).toStrictEqual(['minimal', 'rich']);
        expect(SUBTITLE_BG_OPACITIES).toStrictEqual([0, 40, 75]);
        expect(SUBTITLE_EDGE_PREFS).toStrictEqual([
            'depressed',
            'dropshadow',
            'none',
            'raised',
            'uniform'
        ]);
        expect(SUBTITLE_FONT_SIZE_PREFS).toStrictEqual([
            'extralarge',
            'large',
            'normal',
            'small',
            'smaller'
        ]);
        expect(SUBTITLE_OVERRIDE_MODES).toStrictEqual(['follow', 'override']);
        expect(TV_THEME_IDS).toStrictEqual([
            'cinema',
            'jellyfin',
            'nord',
            'oled'
        ]);
        expect(UI_SCALE_IDS).toStrictEqual(['compact', 'large', 'standard']);
        expect(UP_NEXT_WINDOW_SECS).toStrictEqual([15, 30, 45]);
        expect(DEVICE_PROFILES_PREF_KEY).toBe('deviceProfiles');
        expect(MAX_DEVICE_PROFILES).toBe(12);
        expect(Object.isFrozen(CURATED_ACCENT_PRESETS)).toBe(true);
        expect(CURATED_ACCENT_PRESETS).toStrictEqual([
            { hex: '#88C0D0', id: 'nord-frost', label: 'Nord Frost' },
            { hex: '#00A4DC', id: 'jellyfin-cyan', label: 'Jellyfin Cyan' },
            { hex: '#D08770', id: 'aurora-amber', label: 'Aurora Amber' },
            { hex: '#A3BE8C', id: 'aurora-green', label: 'Aurora Green' },
            { hex: '#B48EAD', id: 'aurora-purple', label: 'Aurora Purple' },
            { hex: '#BF616A', id: 'aurora-rose', label: 'Aurora Rose' }
        ]);
        expect(DEFAULT_RECEIVER_PREFERENCES.customAccentHex).toBe('');
        expect(DEFAULT_RECEIVER_PREFERENCES.showAmbientDate).toBe(false);

        expect(normalizeCustomAccentHex('#88c0d0')).toBe('#88C0D0');
        expect(normalizeCustomAccentHex('  #00a4dc  ')).toBe('#00A4DC');
        expect(normalizeCustomAccentHex('')).toBe('');
        expect(normalizeCustomAccentHex('   ')).toBe('');
        expect(normalizeCustomAccentHex('#FFF')).toBe('');
        expect(normalizeCustomAccentHex('88C0D0')).toBe('');
        expect(normalizeCustomAccentHex('#GGGGGG')).toBe('');
        expect(normalizeCustomAccentHex(null)).toBe('');
        expect(normalizeCustomAccentHex(123)).toBe('');

        const custom = parseReceiverPreferences({
            ambientFeedSource: '  FAVORITES ',
            ambientMinimalMode: 'true',
            ambientRotationSec: '60',
            autoPlayNext: false,
            autoSkipOutro: '1',
            bufferProfile: 'STABLE',
            codecBadgeDurationSec: 8,
            customAccentHex: '  #b48ead ',
            disableDolbyVision: true,
            disableHevc: 'true',
            enableAssSubtitles: '0',
            enablePgsSubtitles: false,
            forceStereoDownmix: '1',
            lyricsFontSize: 'LARGE',
            maxResolutionCap: '1080P',
            pauseHudStyle: 'minimal',
            showAmbientDate: 'true',
            showMusicVisualizer: 'false',
            subtitleBgOpacity: '75',
            subtitleEdgeStyle: 'UNIFORM',
            subtitleFontSize: 'extralarge',
            subtitleHdrDimming: false,
            subtitleOverrideMode: 'OVERRIDE',
            subtitleTextColor: '  #a1b2c3  ',
            subtitleVerticalOffset: '-7.6',
            tvTheme: 'OLED',
            uiScale: 'compact',
            upNextWindowSec: 45
        });

        expect(custom.ambientFeedSource).toBe('favorites');
        expect(custom.ambientMinimalMode).toBe(true);
        expect(custom.ambientRotationSec).toBe(60);
        expect(custom.autoPlayNext).toBe(false);
        expect(custom.autoSkipOutro).toBe(true);
        expect(custom.bufferProfile).toBe('stable');
        expect(custom.codecBadgeDurationSec).toBe(8);
        expect(custom.customAccentHex).toBe('#B48EAD');
        expect(custom.disableDolbyVision).toBe(true);
        expect(custom.disableHevc).toBe(true);
        expect(custom.enableAssSubtitles).toBe(false);
        expect(custom.enablePgsSubtitles).toBe(false);
        expect(custom.forceStereoDownmix).toBe(true);
        expect(custom.lyricsFontSize).toBe('large');
        expect(custom.maxResolutionCap).toBe('1080p');
        expect(custom.pauseHudStyle).toBe('minimal');
        expect(custom.showAmbientDate).toBe(true);
        expect(custom.showMusicVisualizer).toBe(false);
        expect(custom.subtitleBgOpacity).toBe(75);
        expect(custom.subtitleEdgeStyle).toBe('uniform');
        expect(custom.subtitleFontSize).toBe('extralarge');
        expect(custom.subtitleHdrDimming).toBe(false);
        expect(custom.subtitleOverrideMode).toBe('override');
        expect(custom.subtitleTextColor).toBe('#A1B2C3');
        expect(custom.subtitleVerticalOffset).toBe(-8);
        expect(custom.tvTheme).toBe('oled');
        expect(custom.uiScale).toBe('compact');
        expect(custom.upNextWindowSec).toBe(45);

        const serialized = serializeReceiverPreferences(custom);

        expect(parseReceiverPreferences(serialized)).toStrictEqual(custom);

        // Custom accent hex & clear edge cases
        expect(
            parseReceiverPreferences({ customAccentHex: '' }, custom)
                .customAccentHex
        ).toBe('');
        expect(
            parseReceiverPreferences({ customAccentHex: '   ' }, custom)
                .customAccentHex
        ).toBe('');
        expect(
            parseReceiverPreferences({ customAccentHex: null }, custom)
                .customAccentHex
        ).toBe('');
        expect(
            parseReceiverPreferences({ customAccentHex: '#FFF' }, custom)
                .customAccentHex
        ).toBe('#B48EAD');
        expect(
            parseReceiverPreferences({ customAccentHex: 123 }, custom)
                .customAccentHex
        ).toBe('#B48EAD');

        // Hex color & clamped offset edge cases
        expect(
            parseReceiverPreferences({ subtitleTextColor: '#FFF' }, custom)
                .subtitleTextColor
        ).toBe('#A1B2C3');
        expect(
            parseReceiverPreferences({ subtitleTextColor: 'FFFFFF' }, custom)
                .subtitleTextColor
        ).toBe('#A1B2C3');
        expect(
            parseReceiverPreferences({ subtitleTextColor: 123 }, custom)
                .subtitleTextColor
        ).toBe('#A1B2C3');

        expect(
            parseReceiverPreferences({ subtitleVerticalOffset: 99 }, custom)
                .subtitleVerticalOffset
        ).toBe(10);
        expect(
            parseReceiverPreferences({ subtitleVerticalOffset: -99 }, custom)
                .subtitleVerticalOffset
        ).toBe(-10);
        expect(
            parseReceiverPreferences({ subtitleVerticalOffset: -0.2 }, custom)
                .subtitleVerticalOffset
        ).toBe(0);
        expect(
            parseReceiverPreferences({ subtitleVerticalOffset: '' }, custom)
                .subtitleVerticalOffset
        ).toBe(-8);
        expect(
            parseReceiverPreferences(
                { subtitleVerticalOffset: 'not-num' },
                custom
            ).subtitleVerticalOffset
        ).toBe(-8);
        expect(
            parseReceiverPreferences(
                { subtitleVerticalOffset: Number.POSITIVE_INFINITY },
                custom
            ).subtitleVerticalOffset
        ).toBe(-8);
        expect(
            parseReceiverPreferences({ subtitleVerticalOffset: false }, custom)
                .subtitleVerticalOffset
        ).toBe(-8);
    });

    test('parses, serializes, and resolves per-device profiles and CustomPrefs bundles safely', () => {
        expect(normalizeDeviceProfileKey('  Living   Room\tTV  ')).toBe(
            'living room tv'
        );
        expect(normalizeDeviceProfileKey('   ')).toBe('');
        expect(normalizeDeviceProfileKey(`${'a'.repeat(63)} bbb`)).toBe(
            'a'.repeat(63)
        );

        expect(parseDeviceProfiles(null)).toStrictEqual({});
        expect(parseDeviceProfiles(undefined)).toStrictEqual({});
        expect(parseDeviceProfiles(42)).toStrictEqual({});
        expect(parseDeviceProfiles([])).toStrictEqual({});
        expect(parseDeviceProfiles('')).toStrictEqual({});
        expect(parseDeviceProfiles('   ')).toStrictEqual({});
        expect(parseDeviceProfiles('{not-json')).toStrictEqual({});
        expect(parseDeviceProfiles('[]')).toStrictEqual({});
        expect(parseDeviceProfiles('null')).toStrictEqual({});

        const rawJson = JSON.stringify({
            '   ': { enableHdr: false },
            '  living   room ': {
                enableHdr: false
            },
            'Bad Entry': 'not-an-object',
            'Bedroom   TV': {
                ambientRotationSec: '15',
                customAccentHex: '#d08770',
                enableHdr: 'false',
                maxBitrateCap: null,
                showAmbientDate: '1',
                subtitleTextColor: '#00ff88',
                subtitleVerticalOffset: 15,
                tvTheme: 'oled',
                unknownField: 'ignored'
            },
            'Empty Entry': {
                ambientRotationSec: 999,
                customAccentHex: '#bad',
                enableHdr: 'nope',
                maxBitrateCap: 'invalid',
                showAmbientDate: 'invalid',
                subtitleTextColor: 'invalid',
                subtitleVerticalOffset: 'bad',
                tvTheme: 'invalid'
            },
            'Living Room': {
                bufferProfile: 'fast',
                customAccentHex: '',
                maxBitrateCap: '12000000'
            }
        });
        const withProto = `{"__proto__":{"enableHdr":false},"constructor":{"enableHdr":false},"prototype":{"enableHdr":false},${rawJson.slice(1)}`;
        const profiles = parseDeviceProfiles(withProto);

        expect(Object.isFrozen(profiles)).toBe(true);
        expect(Object.isFrozen(profiles['bedroom tv'])).toBe(true);
        expect(profiles).toStrictEqual({
            'bedroom tv': {
                ambientRotationSec: 15,
                customAccentHex: '#D08770',
                enableHdr: false,
                maxBitrateCap: null,
                showAmbientDate: true,
                subtitleTextColor: '#00FF88',
                subtitleVerticalOffset: 10,
                tvTheme: 'oled'
            },
            'living room': {
                bufferProfile: 'fast',
                customAccentHex: '',
                maxBitrateCap: 12_000_000
            }
        });

        // Deterministic sorted JSON serialization & empty handling
        expect(serializeDeviceProfiles({})).toBe('');
        expect(
            serializeDeviceProfiles({
                'Empty Device': {}
            })
        ).toBe('');

        const unsortedProfiles = Object.fromEntries([
            [
                'Zebra TV',
                {
                    bufferProfile: 'fast' as const,
                    enableHdr: false,
                    showStatsOverlay: true
                }
            ],
            [
                'Alpha TV',
                {
                    bufferProfile: 'stable' as const,
                    tvTheme: 'cinema' as const
                }
            ]
        ]);
        const serializedA = serializeDeviceProfiles(unsortedProfiles);
        const serializedB = serializeDeviceProfiles({
            'alpha tv': { bufferProfile: 'stable', tvTheme: 'cinema' },
            'zebra tv': {
                bufferProfile: 'fast',
                enableHdr: false,
                showStatsOverlay: true
            }
        });

        expect(serializedA).toBe(serializedB);
        expect(serializedA).toBe(
            '{"alpha tv":{"bufferProfile":"stable","tvTheme":"cinema"},"zebra tv":{"bufferProfile":"fast","enableHdr":false,"showStatsOverlay":true}}'
        );
        expect(parseDeviceProfiles(serializedA)).toStrictEqual({
            'alpha tv': { bufferProfile: 'stable', tvTheme: 'cinema' },
            'zebra tv': {
                bufferProfile: 'fast',
                enableHdr: false,
                showStatsOverlay: true
            }
        });

        // Cap at MAX_DEVICE_PROFILES (12)
        const manyDevices: Record<string, Record<string, unknown>> = {};

        for (let i = 1; i <= MAX_DEVICE_PROFILES + 3; i += 1) {
            manyDevices[`Device ${i}`] = { enableHdr: false };
        }

        const cappedProfiles = parseDeviceProfiles(manyDevices);

        expect(Object.keys(cappedProfiles)).toHaveLength(MAX_DEVICE_PROFILES);

        // Reject oversized JSON payloads before JSON.parse
        const oversizedJson = `{"tv":{"tvTheme":"oled"},"pad":"${'x'.repeat(MAX_DEVICE_PROFILES_JSON_LENGTH)}"}`;

        expect(oversizedJson.length).toBeGreaterThan(
            MAX_DEVICE_PROFILES_JSON_LENGTH
        );
        expect(parseDeviceProfiles(oversizedJson)).toStrictEqual({});

        // Cap scanned entries at MAX_DEVICE_PROFILE_ENTRIES_SCANNED (64)
        const manyInvalidThenValid: Record<string, unknown> = {};

        for (let i = 0; i < MAX_DEVICE_PROFILE_ENTRIES_SCANNED; i += 1) {
            manyInvalidThenValid[`empty-${i}`] = {};
        }

        manyInvalidThenValid['late-valid-tv'] = { tvTheme: 'oled' };
        expect(parseDeviceProfiles(manyInvalidThenValid)).toStrictEqual({});

        const lastScannedValid: Record<string, unknown> = {};

        for (let i = 0; i < MAX_DEVICE_PROFILE_ENTRIES_SCANNED - 1; i += 1) {
            lastScannedValid[`empty-${i}`] = {};
        }

        lastScannedValid['tv-64'] = { tvTheme: 'oled' };
        expect(parseDeviceProfiles(lastScannedValid)).toStrictEqual({
            'tv-64': { tvTheme: 'oled' }
        });

        // resolveDevicePreferences
        const globalPrefs = parseReceiverPreferences({
            enableHdr: true,
            maxBitrateCap: 20_000_000,
            tvTheme: 'nord'
        });

        expect(resolveDevicePreferences(globalPrefs, profiles)).toBe(
            globalPrefs
        );
        expect(resolveDevicePreferences(globalPrefs, profiles, null)).toBe(
            globalPrefs
        );
        expect(resolveDevicePreferences(globalPrefs, profiles, '   ')).toBe(
            globalPrefs
        );
        expect(
            resolveDevicePreferences(globalPrefs, profiles, 'Unknown TV')
        ).toBe(globalPrefs);

        const bedroomResolved = resolveDevicePreferences(
            globalPrefs,
            profiles,
            '  BEDROOM  tv '
        );

        expect(Object.isFrozen(bedroomResolved)).toBe(true);
        expect(bedroomResolved.customAccentHex).toBe('#D08770');
        expect(bedroomResolved.enableHdr).toBe(false);
        expect(bedroomResolved.maxBitrateCap).toBeNull();
        expect(bedroomResolved.showAmbientDate).toBe(true);
        expect(bedroomResolved.tvTheme).toBe('oled');
        expect(bedroomResolved.subtitleTextColor).toBe('#00FF88');
        expect(bedroomResolved.subtitleVerticalOffset).toBe(10);

        const rawKeyResolved = resolveDevicePreferences(
            globalPrefs,
            { 'Den TV': { disableHevc: true } },
            'den tv'
        );

        expect(rawKeyResolved.disableHevc).toBe(true);

        // parseCustomPrefsBundle
        const emptyBundle = parseCustomPrefsBundle(null);

        expect(Object.isFrozen(emptyBundle)).toBe(true);
        expect(emptyBundle.preferences).toBe(DEFAULT_RECEIVER_PREFERENCES);
        expect(emptyBundle.deviceProfiles).toStrictEqual({});

        const noProfilesBundle = parseCustomPrefsBundle({
            tvTheme: 'cinema'
        });

        expect(noProfilesBundle.preferences.tvTheme).toBe('cinema');
        expect(noProfilesBundle.deviceProfiles).toStrictEqual({});

        const fullBundle = parseCustomPrefsBundle({
            [DEVICE_PROFILES_PREF_KEY]: serializedA,
            tvTheme: 'jellyfin'
        });

        expect(fullBundle.preferences.tvTheme).toBe('jellyfin');
        expect(fullBundle.deviceProfiles).toStrictEqual({
            'alpha tv': { bufferProfile: 'stable', tvTheme: 'cinema' },
            'zebra tv': {
                bufferProfile: 'fast',
                enableHdr: false,
                showStatsOverlay: true
            }
        });
    });
});

describe('recovery module', () => {
    test('classifies CAF detailed error codes and merges user preferences with recovery overrides', () => {
        expect(classifyPlaybackError(undefined)).toBe('video');
        expect(classifyPlaybackError('')).toBe('video');
        expect(classifyPlaybackError('905')).toBe('video');
        expect(classifyPlaybackError('102')).toBe('network');
        expect(classifyPlaybackError('104')).toBe('network');
        expect(classifyPlaybackError('NETWORK_ERROR')).toBe('network');
        expect(classifyPlaybackError('HTTP_503')).toBe('network');
        expect(classifyPlaybackError('Request timeout')).toBe('network');
        expect(classifyPlaybackError('HLS_MANIFEST_LOAD_ERROR')).toBe(
            'network'
        );
        expect(classifyPlaybackError('301')).toBe('audio');
        expect(classifyPlaybackError('302')).toBe('audio');
        expect(classifyPlaybackError('AUDIO_DECODER_INIT_FAILED')).toBe(
            'audio'
        );
        expect(classifyPlaybackError('SUBTITLE_LOAD_ERROR')).toBe('subtitle');
        expect(classifyPlaybackError('CAPTION_PARSE_FAILED')).toBe('subtitle');
        expect(classifyPlaybackError('TEXT_TRACK_TIMEOUT')).toBe('network');
        expect(classifyPlaybackError('TEXT_TRACK_PARSE_ERROR')).toBe(
            'subtitle'
        );
        expect(classifyPlaybackError('PGS_DECODER_FAILED')).toBe('subtitle');
        expect(classifyPlaybackError('ASS_RENDER_FAILED')).toBe('subtitle');
        expect(classifyPlaybackError('SSA_FONT_ERROR')).toBe('subtitle');
        expect(classifyPlaybackError('PASSTHROUGH_ERROR')).toBe('video');
        expect(classifyPlaybackError('CLASS_CAST_ERROR')).toBe('video');
        expect(classifyPlaybackError('ASSERTION_FAILED')).toBe('video');
        expect(classifyPlaybackError('MESSAGE_DECODE_ERROR')).toBe('video');
        expect(classifyPlaybackError('BYPASS_FAILED')).toBe('video');

        // compareEntryKey returns -1, 0, and 1 deterministically
        expect(compareEntryKey(['a', 1], ['b', 2])).toBe(-1);
        expect(compareEntryKey(['b', 1], ['a', 2])).toBe(1);
        expect(compareEntryKey(['same', 1], ['same', 2])).toBe(0);

        const initial = createInitialRecoveryState();

        expect(Object.isFrozen(initial)).toBe(true);
        expect(initial.overrides).toBe(EMPTY_CAPABILITY_OVERRIDES);

        const mergedAllEnabled = mergeCapabilityOverrides(initial.overrides, {
            enableClientSubtitles: true,
            enableHdr: true,
            enableSurroundSound: true
        });

        expect(mergedAllEnabled).toStrictEqual(EMPTY_CAPABILITY_OVERRIDES);

        const mergedDisabledByPrefs = mergeCapabilityOverrides(
            initial.overrides,
            {
                enableClientSubtitles: false,
                enableHdr: false,
                enableSurroundSound: false
            }
        );

        expect(mergedDisabledByPrefs).toStrictEqual({
            disableAssSubtitles: false,
            disableAv1: false,
            disableClientSubtitles: true,
            disableDolbyVision: false,
            disableHdr: true,
            disableHevc: false,
            disablePgsSubtitles: false,
            disableSurround: true,
            forceStereoDownmix: false,
            maxResolutionCap: 'auto'
        });

        const mergedDisabledByRecovery = mergeCapabilityOverrides(
            Object.freeze({
                disableAssSubtitles: true,
                disableAv1: true,
                disableClientSubtitles: true,
                disableDolbyVision: true,
                disableHdr: true,
                disableHevc: true,
                disablePgsSubtitles: true,
                disableSurround: true,
                forceStereoDownmix: true,
                maxResolutionCap: '1080p'
            }),
            {
                enableClientSubtitles: true,
                enableHdr: true,
                enableSurroundSound: true,
                maxResolutionCap: 'auto'
            }
        );

        expect(mergedDisabledByRecovery).toStrictEqual({
            disableAssSubtitles: true,
            disableAv1: true,
            disableClientSubtitles: true,
            disableDolbyVision: true,
            disableHdr: true,
            disableHevc: true,
            disablePgsSubtitles: true,
            disableSurround: true,
            forceStereoDownmix: true,
            maxResolutionCap: '1080p'
        });

        const mergedV44Prefs = mergeCapabilityOverrides(
            Object.freeze({
                disableAv1: false,
                disableClientSubtitles: false,
                disableHdr: false,
                disableHevc: false,
                disableSurround: false
            }),
            {
                disableDolbyVision: true,
                disableHevc: true,
                enableAssSubtitles: false,
                enableClientSubtitles: true,
                enableHdr: true,
                enablePgsSubtitles: false,
                enableSurroundSound: true,
                forceStereoDownmix: true,
                maxResolutionCap: '4k'
            }
        );

        expect(mergedV44Prefs).toStrictEqual({
            disableAssSubtitles: true,
            disableAv1: false,
            disableClientSubtitles: false,
            disableDolbyVision: true,
            disableHdr: false,
            disableHevc: true,
            disablePgsSubtitles: true,
            disableSurround: false,
            forceStereoDownmix: true,
            maxResolutionCap: '4k'
        });
    });

    test('walks full surgical multi-step recovery sequence before falling back to transcode and exhausting', () => {
        let recovery = createInitialRecoveryState();
        const streamTraits = {
            isHdrActive: true,
            isHevcOrAv1Active: true,
            isSurroundActive: true,
            isTranscoding: false
        };

        const stepNet = computeNextRecoveryStep(recovery, {
            ...streamTraits,
            detailedErrorCode: '104'
        });

        expect(stepNet.kind).toBe('retry');

        if (stepNet.kind === 'retry') {
            expect(stepNet.forceTranscode).toBe(false);
            expect(stepNet.nextRecovery.networkRetryCount).toBe(1);
            recovery = stepNet.nextRecovery;
        }

        const stepAudio = computeNextRecoveryStep(recovery, {
            ...streamTraits,
            detailedErrorCode: '301'
        });

        expect(stepAudio.kind).toBe('retry');

        if (stepAudio.kind === 'retry') {
            expect(stepAudio.forceTranscode).toBe(false);
            expect(stepAudio.nextRecovery.overrides.disableSurround).toBe(true);
            recovery = stepAudio.nextRecovery;
        }

        const stepHdr = computeNextRecoveryStep(recovery, {
            ...streamTraits,
            detailedErrorCode: '302'
        });

        expect(stepHdr.kind).toBe('retry');

        if (stepHdr.kind === 'retry') {
            expect(stepHdr.forceTranscode).toBe(false);
            expect(stepHdr.nextRecovery.overrides.disableHdr).toBe(true);
            recovery = stepHdr.nextRecovery;
        }

        const partialHevcDisabled = Object.freeze({
            ...recovery,
            overrides: Object.freeze({
                ...recovery.overrides,
                disableHevc: true
            })
        });
        const stepAv1 = computeNextRecoveryStep(partialHevcDisabled, {
            ...streamTraits,
            detailedErrorCode: '905'
        });

        expect(stepAv1.kind).toBe('retry');

        if (stepAv1.kind === 'retry') {
            expect(stepAv1.forceTranscode).toBe(false);
            expect(stepAv1.nextRecovery.overrides.disableAv1).toBe(true);
            expect(stepAv1.nextRecovery.overrides.disableHevc).toBe(true);
            recovery = stepAv1.nextRecovery;
        }

        const stepTranscode = computeNextRecoveryStep(recovery, {
            ...streamTraits,
            detailedErrorCode: '104'
        });

        expect(stepTranscode.kind).toBe('retry');

        if (stepTranscode.kind === 'retry') {
            expect(stepTranscode.forceTranscode).toBe(true);
            expect(stepTranscode.nextRecovery.usedForceTranscode).toBe(true);
            recovery = stepTranscode.nextRecovery;
        }

        const exhaustedNamed = computeNextRecoveryStep(recovery, {
            ...streamTraits,
            detailedErrorCode: '905',
            isTranscoding: true
        });

        expect(exhaustedNamed).toStrictEqual({
            kind: 'exhausted',
            message: 'Playback failed (905)'
        });

        const exhaustedDefault = computeNextRecoveryStep(recovery, {
            isHdrActive: false,
            isHevcOrAv1Active: false,
            isSurroundActive: false,
            isTranscoding: true
        });

        expect(exhaustedDefault).toStrictEqual({
            kind: 'exhausted',
            message: 'Playback failed (MediaError)'
        });
    });

    test('triggers HEVC/AV1 downgrade directly when disableHevc is false and skips inapplicable steps', () => {
        const directHevc = computeNextRecoveryStep(
            createInitialRecoveryState(),
            {
                detailedErrorCode: '301',
                isHdrActive: false,
                isHevcOrAv1Active: true,
                isSurroundActive: false,
                isTranscoding: false
            }
        );

        expect(directHevc.kind).toBe('retry');

        if (directHevc.kind === 'retry') {
            expect(directHevc.nextRecovery.overrides.disableHevc).toBe(true);
            expect(directHevc.nextRecovery.overrides.disableAv1).toBe(true);
        }
    });

    test('steps Dolby Vision down to HDR10 before SDR and falls back to server-rendered subtitles on subtitle errors', () => {
        let recovery = createInitialRecoveryState();

        const subStep = computeNextRecoveryStep(recovery, {
            detailedErrorCode: 'SUBTITLE_RENDER_FAILED',
            isClientSubtitleActive: true,
            isDolbyVisionActive: true,
            isHdrActive: true,
            isHevcOrAv1Active: true,
            isSurroundActive: true,
            isTranscoding: false
        });

        expect(subStep.kind).toBe('retry');

        if (subStep.kind === 'retry') {
            expect(subStep.reason).toBe(
                'Falling back to server-rendered subtitles'
            );
            expect(subStep.nextRecovery.overrides.disableClientSubtitles).toBe(
                true
            );
            expect(subStep.nextRecovery.overrides.disableDolbyVision).toBe(
                false
            );
            expect(subStep.nextRecovery.overrides.disableHdr).toBe(false);
            recovery = subStep.nextRecovery;
        }

        const dvStep = computeNextRecoveryStep(recovery, {
            detailedErrorCode: '905',
            isClientSubtitleActive: true,
            isDolbyVisionActive: true,
            isHdrActive: true,
            isHevcOrAv1Active: true,
            isSurroundActive: false,
            isTranscoding: false
        });

        expect(dvStep.kind).toBe('retry');

        if (dvStep.kind === 'retry') {
            expect(dvStep.reason).toBe(
                'Falling back from Dolby Vision to HDR10'
            );
            expect(dvStep.nextRecovery.overrides.disableDolbyVision).toBe(true);
            expect(dvStep.nextRecovery.overrides.disableHdr).toBe(false);
            recovery = dvStep.nextRecovery;
        }

        const hdrStep = computeNextRecoveryStep(recovery, {
            detailedErrorCode: '905',
            isClientSubtitleActive: false,
            isDolbyVisionActive: true,
            isHdrActive: true,
            isHevcOrAv1Active: true,
            isSurroundActive: false,
            isTranscoding: false
        });

        expect(hdrStep.kind).toBe('retry');

        if (hdrStep.kind === 'retry') {
            expect(hdrStep.reason).toBe('Falling back to SDR video');
            expect(hdrStep.nextRecovery.overrides.disableHdr).toBe(true);
        }

        const genericErrorSubFallback = computeNextRecoveryStep(
            createInitialRecoveryState(),
            {
                detailedErrorCode: '905',
                isClientSubtitleActive: true,
                isDolbyVisionActive: false,
                isHdrActive: false,
                isHevcOrAv1Active: false,
                isSurroundActive: false,
                isTranscoding: false
            }
        );

        expect(genericErrorSubFallback.kind).toBe('retry');

        if (genericErrorSubFallback.kind === 'retry') {
            expect(genericErrorSubFallback.reason).toBe(
                'Falling back to server-rendered subtitles'
            );
            expect(
                genericErrorSubFallback.nextRecovery.overrides
                    .disableClientSubtitles
            ).toBe(true);
        }

        const hdrAlreadyDisabled = computeNextRecoveryStep(
            Object.freeze({
                ...createInitialRecoveryState(),
                overrides: Object.freeze({
                    ...EMPTY_CAPABILITY_OVERRIDES,
                    disableHdr: true
                })
            }),
            {
                detailedErrorCode: '905',
                isDolbyVisionActive: true,
                isHdrActive: true,
                isHevcOrAv1Active: false,
                isSurroundActive: false,
                isTranscoding: false
            }
        );

        expect(hdrAlreadyDisabled.kind).toBe('retry');

        if (hdrAlreadyDisabled.kind === 'retry') {
            expect(hdrAlreadyDisabled.forceTranscode).toBe(true);
        }
    });

    test('localizes all 7 recovery reason strings across de, es, and fr', () => {
        const netDe = computeNextRecoveryStep(
            createInitialRecoveryState(),
            {
                detailedErrorCode: '104',
                isHdrActive: false,
                isHevcOrAv1Active: false,
                isSurroundActive: false,
                isTranscoding: false
            },
            'de'
        );
        const subEs = computeNextRecoveryStep(
            createInitialRecoveryState(),
            {
                detailedErrorCode: 'SUBTITLE_ERROR',
                isClientSubtitleActive: true,
                isHdrActive: false,
                isHevcOrAv1Active: false,
                isSurroundActive: false,
                isTranscoding: false
            },
            'es'
        );
        const audioFr = computeNextRecoveryStep(
            createInitialRecoveryState(),
            {
                detailedErrorCode: '301',
                isHdrActive: false,
                isHevcOrAv1Active: false,
                isSurroundActive: true,
                isTranscoding: false
            },
            'fr'
        );
        const dvDe = computeNextRecoveryStep(
            createInitialRecoveryState(),
            {
                detailedErrorCode: '905',
                isDolbyVisionActive: true,
                isHdrActive: true,
                isHevcOrAv1Active: false,
                isSurroundActive: false,
                isTranscoding: false
            },
            'de'
        );
        const sdrEs = computeNextRecoveryStep(
            createInitialRecoveryState(),
            {
                detailedErrorCode: '905',
                isHdrActive: true,
                isHevcOrAv1Active: false,
                isSurroundActive: false,
                isTranscoding: false
            },
            'es'
        );
        const h264Fr = computeNextRecoveryStep(
            createInitialRecoveryState(),
            {
                detailedErrorCode: '905',
                isHdrActive: false,
                isHevcOrAv1Active: true,
                isSurroundActive: false,
                isTranscoding: false
            },
            'fr'
        );
        const txDe = computeNextRecoveryStep(
            createInitialRecoveryState(),
            {
                detailedErrorCode: '905',
                isHdrActive: false,
                isHevcOrAv1Active: false,
                isSurroundActive: false,
                isTranscoding: false
            },
            'de'
        );

        expect(netDe.kind === 'retry' ? netDe.reason : '').toBe(
            'Erneuter Versuch nach kurzzeitigem Netzwerkfehler'
        );
        expect(subEs.kind === 'retry' ? subEs.reason : '').toBe(
            'Cambiando a subtítulos procesados por el servidor'
        );
        expect(audioFr.kind === 'retry' ? audioFr.reason : '').toBe(
            'Passage en audio stéréo'
        );
        expect(dvDe.kind === 'retry' ? dvDe.reason : '').toBe(
            'Wechsel von Dolby Vision zu HDR10'
        );
        expect(sdrEs.kind === 'retry' ? sdrEs.reason : '').toBe(
            'Cambiando a video SDR'
        );
        expect(h264Fr.kind === 'retry' ? h264Fr.reason : '').toBe(
            'Passage à la vidéo H.264'
        );
        expect(txDe.kind === 'retry' ? txDe.reason : '').toBe(
            'Wechsel zu Server-Transkodierung'
        );
    });
});

describe('segments module', () => {
    test('normalizes, filters invalid entries, sorts segments, and formats every segment type label', () => {
        expect(normalizeMediaSegments(null)).toStrictEqual([]);
        expect(normalizeMediaSegments(undefined)).toStrictEqual([]);
        expect(normalizeMediaSegments([])).toStrictEqual([]);

        const raw: readonly MediaSegmentDto[] = [
            {
                EndTicks: 1_200_000_000,
                Id: 'seg-intro',
                StartTicks: 300_000_000,
                Type: 'Intro'
            },
            {
                EndTicks: 200_000_000,
                Id: 'seg-recap',
                StartTicks: 50_000_000,
                Type: 'Recap'
            },
            {
                EndTicks: 100_000_000,
                Id: 'seg-bad-range',
                StartTicks: 100_000_000,
                Type: 'Commercial'
            },
            {
                EndTicks: 400_000_000,
                Id: '',
                StartTicks: 100_000_000,
                Type: 'Preview'
            }
        ];

        const normalized = normalizeMediaSegments(raw);

        expect(Object.isFrozen(normalized)).toBe(true);
        expect(normalized).toStrictEqual([
            { endSec: 20, id: 'seg-recap', startSec: 5, type: 'Recap' },
            { endSec: 120, id: 'seg-intro', startSec: 30, type: 'Intro' }
        ]);

        expect(formatSegmentSkipLabel('Intro')).toBe('Skipped Intro');
        expect(formatSegmentSkipLabel('Recap')).toBe('Skipped Recap');
        expect(formatSegmentSkipLabel('Commercial')).toBe('Skipped Ad');
        expect(formatSegmentSkipLabel('Preview')).toBe('Skipped Preview');
        expect(formatSegmentSkipLabel('Outro')).toBe('Skipping credits');
        expect(formatSegmentSkipLabel('Unknown')).toBe('Skipped Segment');

        expect(formatSegmentSkipLabel('Intro', 'de')).toBe(
            'Intro übersprungen'
        );
        expect(formatSegmentSkipLabel('Recap', 'de')).toBe(
            'Rückblick übersprungen'
        );
        expect(formatSegmentSkipLabel('Commercial', 'de')).toBe(
            'Werbung übersprungen'
        );
        expect(formatSegmentSkipLabel('Preview', 'de')).toBe(
            'Vorschau übersprungen'
        );
        expect(formatSegmentSkipLabel('Outro', 'de')).toBe(
            'Abspann wird übersprungen'
        );
        expect(formatSegmentSkipLabel('Unknown', 'de')).toBe(
            'Segment übersprungen'
        );

        expect(formatSegmentSkipLabel('Intro', 'es')).toBe('Intro omitida');
        expect(formatSegmentSkipLabel('Outro', 'es')).toBe('Saltando créditos');
        expect(formatSegmentSkipLabel('Unknown', 'es')).toBe(
            'Segmento omitido'
        );
        expect(formatSegmentSkipLabel('Intro', 'fr')).toBe('Intro ignorée');
        expect(formatSegmentSkipLabel('Outro', 'fr')).toBe(
            'Générique de fin ignoré'
        );
        expect(formatSegmentSkipLabel('Unknown', 'fr')).toBe('Segment ignoré');
    });

    test('evaluates auto-skip preferences, manual skippable windows, overlaps, and outro countdowns', () => {
        const segments = normalizeMediaSegments([
            {
                EndTicks: 300_000_000,
                Id: 'recap-1',
                StartTicks: 0,
                Type: 'Recap'
            },
            {
                EndTicks: 900_000_000,
                Id: 'intro-1',
                StartTicks: 250_000_000,
                Type: 'Intro'
            },
            {
                EndTicks: 950_000_000,
                Id: 'intro-2',
                StartTicks: 400_000_000,
                Type: 'Intro'
            },
            {
                EndTicks: 1_500_000_000,
                Id: 'ad-1',
                StartTicks: 1_200_000_000,
                Type: 'Commercial'
            },
            {
                EndTicks: 2_000_000_000,
                Id: 'unknown-1',
                StartTicks: 1_800_000_000,
                Type: 'Unknown'
            },
            {
                EndTicks: 3_000_000_000,
                Id: 'outro-1',
                StartTicks: 2_700_000_000,
                Type: 'Outro'
            }
        ]);

        const recapOff = evaluateMediaSegments(
            segments,
            [],
            10,
            300,
            DEFAULT_RECEIVER_PREFERENCES
        );

        expect(recapOff.autoSkipSegment).toBeNull();
        expect(recapOff.skippableSegment?.id).toBe('recap-1');

        const recapOn = evaluateMediaSegments(segments, [], 10, 300, {
            ...DEFAULT_RECEIVER_PREFERENCES,
            autoSkipRecap: true
        });

        expect(recapOn.autoSkipSegment?.id).toBe('recap-1');

        const overlap = evaluateMediaSegments(
            segments,
            [],
            50,
            300,
            DEFAULT_RECEIVER_PREFERENCES
        );

        expect(overlap.skippableSegment?.id).toBe('intro-1');
        expect(overlap.autoSkipSegment?.id).toBe('intro-1');

        const alreadySkipped = evaluateMediaSegments(
            segments,
            ['intro-1', 'intro-2'],
            50,
            300,
            DEFAULT_RECEIVER_PREFERENCES
        );

        expect(alreadySkipped.skippableSegment?.id).toBe('intro-1');
        expect(alreadySkipped.autoSkipSegment).toBeNull();

        const commercial = evaluateMediaSegments(
            segments,
            [],
            130,
            300,
            DEFAULT_RECEIVER_PREFERENCES
        );

        expect(commercial.skippableSegment?.id).toBe('ad-1');
        expect(commercial.autoSkipSegment).toBeNull();

        const unknownSegment = evaluateMediaSegments(
            segments,
            [],
            190,
            300,
            DEFAULT_RECEIVER_PREFERENCES
        );

        expect(unknownSegment).toStrictEqual({
            autoSkipSegment: null,
            inOutro: false,
            outroRemainingSec: null,
            skippableSegment: null
        });

        const outroWithDuration = evaluateMediaSegments(
            segments,
            [],
            280.4,
            300,
            DEFAULT_RECEIVER_PREFERENCES
        );

        expect(outroWithDuration).toStrictEqual({
            autoSkipSegment: null,
            inOutro: true,
            outroRemainingSec: 20,
            skippableSegment: {
                endSec: 300,
                id: 'outro-1',
                startSec: 270,
                type: 'Outro'
            }
        });

        const outroZeroDuration = evaluateMediaSegments(segments, [], 290, 0, {
            ...DEFAULT_RECEIVER_PREFERENCES,
            autoSkipIntro: true,
            autoSkipRecap: true
        });

        expect(outroZeroDuration.autoSkipSegment).toBeNull();
        expect(outroZeroDuration.inOutro).toBe(true);
        expect(outroZeroDuration.outroRemainingSec).toBe(10);
        expect(outroZeroDuration.skippableSegment?.id).toBe('outro-1');

        const endBoundary = evaluateMediaSegments(
            segments,
            [],
            299.6,
            300,
            DEFAULT_RECEIVER_PREFERENCES
        );

        expect(endBoundary.inOutro).toBe(false);

        const outroAutoSkip = evaluateMediaSegments(segments, [], 280, 300, {
            ...DEFAULT_RECEIVER_PREFERENCES,
            autoSkipOutro: true
        });

        expect(outroAutoSkip.inOutro).toBe(true);
        expect(outroAutoSkip.autoSkipSegment?.id).toBe('outro-1');
        expect(outroAutoSkip.skippableSegment?.id).toBe('outro-1');

        const outroAutoSkipAlreadySkipped = evaluateMediaSegments(
            segments,
            ['outro-1'],
            280,
            300,
            {
                ...DEFAULT_RECEIVER_PREFERENCES,
                autoSkipOutro: true
            }
        );

        expect(outroAutoSkipAlreadySkipped.autoSkipSegment).toBeNull();

        const minimalPrefsWithoutOutro = evaluateMediaSegments(
            segments,
            [],
            280,
            300,
            {
                autoSkipIntro: true,
                autoSkipRecap: false
            }
        );

        expect(minimalPrefsWithoutOutro.autoSkipSegment).toBeNull();
    });

    test('initializes v4.4 state slices in createInitialState immutably', () => {
        const ready = createInitialState();
        const starting = createInitialState('starting');

        expect(Object.isFrozen(ready)).toBe(true);
        expect(ready.bootStage).toBe('ready');
        expect(starting.bootStage).toBe('starting');
        expect(ready.breadcrumbs).toStrictEqual([]);
        expect(Object.isFrozen(ready.breadcrumbs)).toBe(true);
        expect(ready.browseItems).toStrictEqual([]);
        expect(Object.isFrozen(ready.browseItems)).toBe(true);
        expect(ready.sleepTimer).toBeNull();
    });
});

describe('lyrics module', () => {
    test('normalizes synced, unsynced, negative, blank, and unsorted lyrics', () => {
        expect(normalizeLyrics(null)).toStrictEqual([]);
        expect(normalizeLyrics(undefined)).toStrictEqual([]);
        expect(normalizeLyrics([])).toStrictEqual([]);

        const syncedRaw: readonly LyricLineDto[] = [
            { Start: 200_000_000, Text: '  Line Two  ' },
            { Start: 50_000_000, Text: '   ' },
            { Start: -10_000_000, Text: 'Line Zero' },
            { Start: 100_000_000, Text: 'Line One' }
        ];
        const synced = normalizeLyrics(syncedRaw);

        expect(Object.isFrozen(synced)).toBe(true);
        expect(synced).toStrictEqual([
            { startSec: 0, text: 'Line Zero' },
            { startSec: 10, text: 'Line One' },
            { startSec: 20, text: 'Line Two' }
        ]);

        const unsyncedRaw: readonly LyricLineDto[] = [
            { Start: null, Text: 'Verse 1' },
            { Start: Number.NaN, Text: 'Chorus' },
            { Text: '' }
        ];
        const unsynced = normalizeLyrics(unsyncedRaw);

        expect(unsynced).toStrictEqual([
            { startSec: null, text: 'Verse 1' },
            { startSec: null, text: 'Chorus' }
        ]);
    });

    test('resolves 3-line karaoke windows via binary search and falls back cleanly for static/empty lyrics', () => {
        expect(resolveActiveLyricsWindow([], 10)).toBeNull();

        const singleStatic = normalizeLyrics([{ Text: 'Only line' }]);

        expect(resolveActiveLyricsWindow(singleStatic, 0)).toStrictEqual({
            active: 'Only line',
            next: '',
            previous: '',
            synced: false
        });

        const multiStatic = normalizeLyrics([
            { Text: 'First line' },
            { Text: 'Second line' }
        ]);

        expect(resolveActiveLyricsWindow(multiStatic, 42)).toStrictEqual({
            active: 'First line',
            next: 'Second line',
            previous: '',
            synced: false
        });

        const mixedUnsorted = normalizeLyrics([
            { Start: 200_000_000, Text: 'Gamma' },
            { Start: null, Text: 'Header note' },
            { Start: 50_000_000, Text: 'Alpha' },
            { Start: 120_000_000, Text: 'Beta' }
        ]);

        expect(mixedUnsorted).toStrictEqual([
            { startSec: null, text: 'Header note' },
            { startSec: 5, text: 'Alpha' },
            { startSec: 12, text: 'Beta' },
            { startSec: 20, text: 'Gamma' }
        ]);

        expect(resolveActiveLyricsWindow(mixedUnsorted, 2)).toStrictEqual({
            active: '',
            next: 'Alpha',
            previous: '',
            synced: true
        });
        expect(resolveActiveLyricsWindow(mixedUnsorted, 5)).toStrictEqual({
            active: 'Alpha',
            next: 'Beta',
            previous: '',
            synced: true
        });
        expect(resolveActiveLyricsWindow(mixedUnsorted, 15)).toStrictEqual({
            active: 'Beta',
            next: 'Gamma',
            previous: 'Alpha',
            synced: true
        });
        expect(resolveActiveLyricsWindow(mixedUnsorted, 25)).toStrictEqual({
            active: 'Gamma',
            next: '',
            previous: 'Beta',
            synced: true
        });

        const fourUnsynced = normalizeLyrics([
            { Text: 'Line 1' },
            { Text: 'Line 2' },
            { Text: 'Line 3' },
            { Text: 'Line 4' }
        ]);

        expect(resolveActiveLyricsWindow(fourUnsynced, 50, 0)).toStrictEqual({
            active: 'Line 1',
            next: 'Line 2',
            previous: '',
            synced: false
        });
        expect(resolveActiveLyricsWindow(fourUnsynced, -10, 100)).toStrictEqual(
            {
                active: 'Line 1',
                next: 'Line 2',
                previous: '',
                synced: false
            }
        );
        expect(resolveActiveLyricsWindow(fourUnsynced, 30, 100)).toStrictEqual({
            active: 'Line 2',
            next: 'Line 3',
            previous: 'Line 1',
            synced: false
        });
        expect(resolveActiveLyricsWindow(fourUnsynced, 55, 100)).toStrictEqual({
            active: 'Line 3',
            next: 'Line 4',
            previous: 'Line 2',
            synced: false
        });
        expect(resolveActiveLyricsWindow(fourUnsynced, 120, 100)).toStrictEqual(
            {
                active: 'Line 4',
                next: '',
                previous: 'Line 3',
                synced: false
            }
        );
        expect(
            resolveActiveLyricsWindow(fourUnsynced, Number.NaN, 100)
        ).toStrictEqual({
            active: 'Line 1',
            next: 'Line 2',
            previous: '',
            synced: false
        });
        expect(
            resolveActiveLyricsWindow(singleStatic, Number.NaN, 100)
        ).toStrictEqual({
            active: 'Only line',
            next: '',
            previous: '',
            synced: false
        });
    });
});

describe('trickplay module', () => {
    const SERVER = 'https://jellyfin.example';

    const VARIANT_160: TrickplayInfo = {
        Height: 90,
        Interval: 10_000,
        ThumbnailCount: 50,
        TileHeight: 5,
        TileWidth: 5,
        Width: 160
    };
    const VARIANT_320: TrickplayInfo = {
        Height: 180,
        Interval: 10_000,
        ThumbnailCount: 30,
        TileHeight: 5,
        TileWidth: 5,
        Width: 320
    };
    const VARIANT_640: TrickplayInfo = {
        Height: 360,
        Interval: 10_000,
        ThumbnailCount: 30,
        TileHeight: 5,
        TileWidth: 5,
        Width: 640
    };

    const ITEM: JellyfinItem = {
        Id: 'vid 1',
        Trickplay: {
            'ms-main': {
                '160': VARIANT_160,
                '320': VARIANT_320,
                '640': VARIANT_640
            }
        }
    };

    test('returns null for missing item, metadata, server address, or invalid Trickplay variants', () => {
        expect(resolveTrickplayPreview(null, 'ms-main', 10, SERVER)).toBeNull();
        expect(resolveTrickplayPreview({}, 'ms-main', 10, SERVER)).toBeNull();
        expect(
            resolveTrickplayPreview({ Id: 'v1' }, 'ms-main', 10, SERVER)
        ).toBeNull();
        expect(resolveTrickplayPreview(ITEM, 'ms-main', 10, '   ')).toBeNull();
        expect(
            resolveTrickplayPreview(
                { Id: 'v1', Trickplay: {} },
                'ms-main',
                10,
                SERVER
            )
        ).toBeNull();
        expect(
            resolveTrickplayPreview(
                {
                    Id: 'v1',
                    Trickplay: {
                        'ms-bad': {
                            bad: {
                                Height: 0,
                                Interval: 10_000,
                                ThumbnailCount: 10,
                                TileHeight: 5,
                                TileWidth: 5,
                                Width: 320
                            }
                        }
                    }
                },
                'ms-bad',
                10,
                SERVER
            )
        ).toBeNull();
    });

    test('selects ~320px variant, computes multi-tile sprite offsets, clamps boundaries, and falls back across media sources', () => {
        const atZero = resolveTrickplayPreview(ITEM, 'ms-main', -5, SERVER);

        expect(atZero).toStrictEqual({
            height: 180,
            offsetX: 0,
            offsetY: 0,
            tileIndex: 0,
            timestampSec: 0,
            url: 'https://jellyfin.example/Videos/vid%201/Trickplay/320/0.jpg?mediaSourceId=ms-main',
            width: 320
        });
        expect(atZero?.url).not.toContain('api_key');
        expect(Object.isFrozen(atZero)).toBe(true);

        const atNan = resolveTrickplayPreview(ITEM, null, Number.NaN, SERVER);

        expect(atNan?.timestampSec).toBe(0);
        expect(atNan?.tileIndex).toBe(0);
        expect(atNan?.url).toBe(
            'https://jellyfin.example/Videos/vid%201/Trickplay/320/0.jpg?mediaSourceId=ms-main'
        );

        const tileZeroMid = resolveTrickplayPreview(
            ITEM,
            'ms-missing',
            75,
            SERVER
        );

        expect(tileZeroMid).toStrictEqual({
            height: 180,
            offsetX: 640,
            offsetY: 180,
            tileIndex: 0,
            timestampSec: 75,
            url: 'https://jellyfin.example/Videos/vid%201/Trickplay/320/0.jpg?mediaSourceId=ms-main',
            width: 320
        });

        const protoFallback = resolveTrickplayPreview(
            ITEM,
            'toString',
            75,
            SERVER
        );

        expect(protoFallback).toStrictEqual(tileZeroMid);

        const tileOne = resolveTrickplayPreview(ITEM, 'ms-main', 272, SERVER);

        expect(tileOne).toStrictEqual({
            height: 180,
            offsetX: 640,
            offsetY: 0,
            tileIndex: 1,
            timestampSec: 272,
            url: 'https://jellyfin.example/Videos/vid%201/Trickplay/320/1.jpg?mediaSourceId=ms-main',
            width: 320
        });

        const clampedEnd = resolveTrickplayPreview(
            ITEM,
            'ms-main',
            9_999,
            SERVER
        );

        expect(clampedEnd).toStrictEqual({
            height: 180,
            offsetX: 1280,
            offsetY: 0,
            tileIndex: 1,
            timestampSec: 9_999,
            url: 'https://jellyfin.example/Videos/vid%201/Trickplay/320/1.jpg?mediaSourceId=ms-main',
            width: 320
        });
    });
});
