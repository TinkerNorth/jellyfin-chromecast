import { describe, expect, test } from 'vitest';
import {
    applyHdrSubtitleDimming,
    classifyClientSubtitleFormat,
    resolveClientSubtitleSpec,
    resolveEffectiveSubtitleAppearance,
    resolveExternalSubtitleUrl,
    resolveSubtitleFontScale,
    resolveSubtitleSwitchAction,
    resolveTextTrackStyle,
    resolveVttRenderStyle,
    type SubtitleStyleOverridePrefs
} from '../subtitles';

const SERVER = 'https://jellyfin.example';

describe('domain/subtitles', () => {
    test('classifies PGS, ASS/SSA, and WebVTT/SRT/text codecs for client-side canvas rendering', () => {
        expect(classifyClientSubtitleFormat('pgssub')).toBe('pgs');
        expect(classifyClientSubtitleFormat(' PGSSUB ')).toBe('pgs');
        expect(classifyClientSubtitleFormat('pgs')).toBe('pgs');
        expect(classifyClientSubtitleFormat('hdmv_pgs_subtitle')).toBe('pgs');

        expect(classifyClientSubtitleFormat('ass')).toBe('ass');
        expect(classifyClientSubtitleFormat('SSA')).toBe('ass');

        expect(classifyClientSubtitleFormat('vtt')).toBe('vtt');
        expect(classifyClientSubtitleFormat('WebVTT')).toBe('vtt');
        expect(classifyClientSubtitleFormat('subrip')).toBe('vtt');
        expect(classifyClientSubtitleFormat('srt')).toBe('vtt');
        expect(classifyClientSubtitleFormat('ttml')).toBeNull();
        expect(classifyClientSubtitleFormat('sub')).toBe('vtt');
        expect(classifyClientSubtitleFormat('mov_text')).toBe('vtt');
        expect(classifyClientSubtitleFormat('text')).toBe('vtt');

        expect(classifyClientSubtitleFormat('dvdsub')).toBeNull();
        expect(classifyClientSubtitleFormat('   ')).toBeNull();
        expect(classifyClientSubtitleFormat('')).toBeNull();
        expect(classifyClientSubtitleFormat(null)).toBeNull();
        expect(classifyClientSubtitleFormat(undefined)).toBeNull();
        expect(classifyClientSubtitleFormat('toString')).toBeNull();
    });

    test('resolves external URLs and client subtitle specs including allowAss and allowPgs toggles', () => {
        const vttExt = {
            Codec: 'vtt',
            DeliveryMethod: 'External' as const,
            DeliveryUrl: '/subs/en.vtt',
            Index: 2
        };
        const srtExt = {
            Codec: 'subrip',
            DeliveryMethod: 'External' as const,
            DeliveryUrl: '/subs/en.srt',
            Index: 3
        };
        const pgsExt = {
            Codec: 'pgssub',
            DeliveryMethod: 'External' as const,
            DeliveryUrl: '/subs/en.sup',
            Index: 5
        };
        const assExtAbsolute = {
            Codec: 'ass',
            DeliveryMethod: 'External' as const,
            DeliveryUrl: 'https://cdn.example/jp.ass',
            Index: 6,
            IsExternalUrl: true
        };
        const noUrl = {
            Codec: 'pgssub',
            DeliveryMethod: 'External' as const,
            Index: 7
        };
        const unknownExt = {
            Codec: 'dvdsub',
            DeliveryMethod: 'External' as const,
            DeliveryUrl: '/subs/en.idx',
            Index: 8
        };
        const enc = { DeliveryMethod: 'Encode' as const, Index: 9 };

        expect(resolveExternalSubtitleUrl(noUrl, SERVER)).toBeNull();
        expect(resolveExternalSubtitleUrl(pgsExt, '')).toBeNull();
        expect(resolveExternalSubtitleUrl(pgsExt, SERVER)).toBe(
            'https://jellyfin.example/subs/en.sup'
        );
        expect(resolveExternalSubtitleUrl(assExtAbsolute, SERVER)).toBe(
            'https://cdn.example/jp.ass'
        );

        expect(resolveClientSubtitleSpec(undefined, SERVER)).toBeNull();
        expect(resolveClientSubtitleSpec(enc, SERVER)).toBeNull();
        expect(resolveClientSubtitleSpec(unknownExt, SERVER)).toBeNull();
        expect(resolveClientSubtitleSpec(noUrl, SERVER)).toBeNull();

        expect(resolveClientSubtitleSpec(vttExt, SERVER)).toStrictEqual({
            format: 'vtt',
            url: 'https://jellyfin.example/subs/en.vtt'
        });
        expect(resolveClientSubtitleSpec(srtExt, SERVER)).toStrictEqual({
            format: 'vtt',
            url: 'https://jellyfin.example/subs/en.srt'
        });
        expect(resolveClientSubtitleSpec(pgsExt, SERVER)).toStrictEqual({
            format: 'pgs',
            url: 'https://jellyfin.example/subs/en.sup'
        });
        expect(resolveClientSubtitleSpec(assExtAbsolute, SERVER)).toStrictEqual(
            {
                format: 'ass',
                url: 'https://cdn.example/jp.ass'
            }
        );

        expect(
            resolveClientSubtitleSpec(assExtAbsolute, SERVER, {
                allowAss: false
            })
        ).toBeNull();
        expect(
            resolveClientSubtitleSpec(assExtAbsolute, SERVER, {
                allowAss: true,
                allowPgs: false
            })
        ).toStrictEqual({
            format: 'ass',
            url: 'https://cdn.example/jp.ass'
        });
        expect(
            resolveClientSubtitleSpec(pgsExt, SERVER, { allowPgs: false })
        ).toBeNull();
        expect(
            resolveClientSubtitleSpec(pgsExt, SERVER, {
                allowAss: false,
                allowPgs: true
            })
        ).toStrictEqual({
            format: 'pgs',
            url: 'https://jellyfin.example/subs/en.sup'
        });
        expect(
            resolveClientSubtitleSpec(vttExt, SERVER, {
                allowAss: false,
                allowPgs: false
            })
        ).toStrictEqual({
            format: 'vtt',
            url: 'https://jellyfin.example/subs/en.vtt'
        });
        expect(
            resolveClientSubtitleSpec(vttExt, SERVER, { allowVtt: false })
        ).toBeNull();
        expect(
            resolveClientSubtitleSpec(srtExt, SERVER, { allowVtt: false })
        ).toBeNull();
        expect(
            resolveClientSubtitleSpec(vttExt, SERVER, { allowVtt: true })
        ).toStrictEqual({
            format: 'vtt',
            url: 'https://jellyfin.example/subs/en.vtt'
        });
        expect(
            resolveClientSubtitleSpec(
                {
                    Codec: 'ttml',
                    DeliveryMethod: 'External' as const,
                    DeliveryUrl: '/subs/de.ttml',
                    Index: 11
                },
                SERVER
            )
        ).toBeNull();
    });

    test('resolves subtitle switch actions for disable, noop, HLS, external client VTT/ASS/PGS, unknown external, and encoded reload', () => {
        const vttExt = {
            Codec: 'vtt',
            DeliveryMethod: 'External' as const,
            DeliveryUrl: '/subs/en.vtt',
            Index: 2
        };
        const pgsExt = {
            Codec: 'pgssub',
            DeliveryMethod: 'External' as const,
            DeliveryUrl: '/subs/en.sup',
            Index: 5
        };
        const assExt = {
            Codec: 'ass',
            DeliveryMethod: 'External' as const,
            DeliveryUrl: 'https://cdn.example/jp.ass',
            Index: 6,
            IsExternalUrl: true
        };
        const vttNoUrl = {
            Codec: 'vtt',
            DeliveryMethod: 'External' as const,
            Index: 7
        };
        const unknownCodecExt = {
            DeliveryMethod: 'External' as const,
            DeliveryUrl: '/subs/other.sub',
            Index: 10
        };
        const hlsSub = {
            Codec: 'vtt',
            DeliveryMethod: 'Hls' as const,
            Index: 8
        };
        const enc = { DeliveryMethod: 'Encode' as const, Index: 3 };
        const embed = { DeliveryMethod: 'Embed' as const, Index: 4 };

        expect(resolveSubtitleSwitchAction(undefined, -1, undefined)).toEqual({
            kind: 'disable'
        });
        expect(resolveSubtitleSwitchAction(undefined, null, undefined)).toEqual(
            {
                kind: 'disable'
            }
        );
        expect(resolveSubtitleSwitchAction(enc, -1, undefined)).toEqual({
            kind: 'reload-stream',
            targetIndex: -1
        });
        expect(resolveSubtitleSwitchAction(undefined, 9, undefined)).toEqual({
            kind: 'noop'
        });

        expect(
            resolveSubtitleSwitchAction(undefined, 2, vttExt, SERVER)
        ).toEqual({
            format: 'vtt',
            kind: 'apply-client',
            trackIndex: 2,
            url: 'https://jellyfin.example/subs/en.vtt'
        });
        expect(resolveSubtitleSwitchAction(vttExt, 5, pgsExt, SERVER)).toEqual({
            format: 'pgs',
            kind: 'apply-client',
            trackIndex: 5,
            url: 'https://jellyfin.example/subs/en.sup'
        });
        expect(
            resolveSubtitleSwitchAction(undefined, 6, assExt, SERVER)
        ).toEqual({
            format: 'ass',
            kind: 'apply-client',
            trackIndex: 6,
            url: 'https://cdn.example/jp.ass'
        });
        expect(
            resolveSubtitleSwitchAction(undefined, 7, vttNoUrl, SERVER)
        ).toEqual({
            kind: 'reload-stream',
            targetIndex: 7
        });
        expect(
            resolveSubtitleSwitchAction(undefined, 10, unknownCodecExt, SERVER)
        ).toEqual({
            kind: 'apply-vtt',
            trackIndex: 10
        });
        expect(
            resolveSubtitleSwitchAction(undefined, 8, hlsSub, SERVER)
        ).toEqual({
            kind: 'apply-vtt',
            trackIndex: 8
        });
        expect(resolveSubtitleSwitchAction(enc, 8, hlsSub, SERVER)).toEqual({
            kind: 'reload-stream',
            targetIndex: 8
        });
        expect(resolveSubtitleSwitchAction(enc, 2, vttExt, SERVER)).toEqual({
            kind: 'reload-stream',
            targetIndex: 2
        });
        expect(resolveSubtitleSwitchAction(vttExt, 3, enc, SERVER)).toEqual({
            kind: 'reload-stream',
            targetIndex: 3
        });
        expect(resolveSubtitleSwitchAction(vttExt, 4, embed, SERVER)).toEqual({
            kind: 'reload-stream',
            targetIndex: 4
        });
    });

    test('maps font scales and base text track styles', () => {
        expect(resolveSubtitleFontScale('smaller')).toBe(0.75);
        expect(resolveSubtitleFontScale('small')).toBe(0.9);
        expect(resolveSubtitleFontScale('LARGE')).toBe(1.2);
        expect(resolveSubtitleFontScale('ExtraLarge')).toBe(1.4);
        expect(resolveSubtitleFontScale('medium')).toBe(1);
        expect(resolveSubtitleFontScale('toString')).toBe(1);
        expect(resolveSubtitleFontScale('constructor')).toBe(1);
        expect(resolveSubtitleFontScale('')).toBe(1);
        expect(resolveSubtitleFontScale(null)).toBe(1);
        expect(resolveSubtitleFontScale(undefined)).toBe(1);

        expect(
            resolveTextTrackStyle({
                dropShadow: 'uniform',
                fontSize: 'large',
                textBackground: '#112233',
                textColor: '#FAFAFA'
            })
        ).toStrictEqual({
            backgroundColor: '#112233FF',
            edgeColor: '#000000FF',
            edgeType: 'OUTLINE',
            fontFamily: 'sans-serif',
            fontScale: 1.2,
            foregroundColor: '#FAFAFAFF',
            windowColor: '#00000000',
            windowType: 'NONE'
        });

        expect(
            resolveTextTrackStyle({
                dropShadow: 'toString',
                textBackground: 'crimson',
                textColor: 'magenta'
            })
        ).toMatchObject({
            backgroundColor: 'crimson',
            edgeType: 'DROP_SHADOW',
            foregroundColor: 'magenta'
        });

        expect(
            resolveTextTrackStyle({
                dropShadow: 'unknown',
                textBackground: '#11223380',
                textColor: '#AABBCCEE'
            })
        ).toMatchObject({
            backgroundColor: '#11223380',
            edgeType: 'DROP_SHADOW',
            foregroundColor: '#AABBCCEE'
        });

        expect(resolveTextTrackStyle(undefined)).toMatchObject({
            backgroundColor: '#00000000',
            edgeType: 'DROP_SHADOW',
            fontScale: 1,
            foregroundColor: '#FFFFFFFF'
        });
    });

    test('applies HDR subtitle dimming by scaling hex RGB channels by 0.72 and preserving alpha/non-hex inputs', () => {
        expect(applyHdrSubtitleDimming('#FFFFFF', false, true)).toBe('#FFFFFF');
        expect(applyHdrSubtitleDimming('#FFFFFF', true, false)).toBe('#FFFFFF');
        expect(applyHdrSubtitleDimming('#FFFFFF', false, false)).toBe(
            '#FFFFFF'
        );

        expect(applyHdrSubtitleDimming('#FFFFFF', true, true)).toBe('#B8B8B8');
        expect(applyHdrSubtitleDimming('#FFFFFFFF', true, true)).toBe(
            '#B8B8B8FF'
        );
        expect(applyHdrSubtitleDimming(' #ffff0080 ', true, true)).toBe(
            '#B8B80080'
        );
        expect(applyHdrSubtitleDimming('#000000', true, true)).toBe('#000000');

        expect(applyHdrSubtitleDimming('rgb(255,255,255)', true, true)).toBe(
            'rgb(255,255,255)'
        );
        expect(applyHdrSubtitleDimming('#FFF', true, true)).toBe('#FFF');
    });

    test('resolves effective subtitle appearance for follow and override modes with opacity hex conversion', () => {
        const basePrefs: SubtitleStyleOverridePrefs = {
            subtitleBgOpacity: 75,
            subtitleEdgeStyle: 'uniform',
            subtitleFontSize: 'large',
            subtitleHdrDimming: true,
            subtitleOverrideMode: 'follow',
            subtitleTextColor: '#FFFF00',
            subtitleVerticalOffset: 4
        };
        const sender = {
            dropShadow: 'raised',
            fontSize: 'small',
            textBackground: '#11111180',
            textColor: '#EEEEEE',
            verticalPosition: 84
        };

        expect(resolveEffectiveSubtitleAppearance(sender, basePrefs)).toBe(
            sender
        );
        expect(
            resolveEffectiveSubtitleAppearance(null, basePrefs)
        ).toStrictEqual({});
        expect(
            resolveEffectiveSubtitleAppearance(undefined, basePrefs)
        ).toStrictEqual({});

        expect(
            resolveEffectiveSubtitleAppearance(sender, {
                ...basePrefs,
                subtitleBgOpacity: 0,
                subtitleOverrideMode: 'override'
            })
        ).toStrictEqual({
            dropShadow: 'uniform',
            fontSize: 'large',
            textBackground: '#00000000',
            textColor: '#FFFF00',
            verticalPosition: 84
        });

        expect(
            resolveEffectiveSubtitleAppearance(sender, {
                ...basePrefs,
                subtitleBgOpacity: 40,
                subtitleOverrideMode: 'override'
            })
        ).toMatchObject({
            textBackground: '#00000066'
        });

        expect(
            resolveEffectiveSubtitleAppearance(null, {
                ...basePrefs,
                subtitleBgOpacity: 75,
                subtitleOverrideMode: 'override'
            })
        ).toStrictEqual({
            dropShadow: 'uniform',
            fontSize: 'large',
            textBackground: '#000000BF',
            textColor: '#FFFF00',
            verticalPosition: null
        });

        expect(
            resolveEffectiveSubtitleAppearance(undefined, {
                ...basePrefs,
                subtitleBgOpacity: 150,
                subtitleOverrideMode: 'override'
            }).textBackground
        ).toBe('#000000FF');

        expect(
            resolveEffectiveSubtitleAppearance(undefined, {
                ...basePrefs,
                subtitleBgOpacity: Number.NaN,
                subtitleOverrideMode: 'override'
            }).textBackground
        ).toBe('#00000000');
    });

    test('resolves VttRenderStyle with HDR dimming and clamped verticalOffsetPct in [-10, 10]', () => {
        const defaults = resolveVttRenderStyle();

        expect(Object.isFrozen(defaults)).toBe(true);
        expect(defaults).toStrictEqual({
            backgroundColor: '#00000000',
            edgeColor: '#000000FF',
            edgeType: 'DROP_SHADOW',
            fontFamily: 'sans-serif',
            fontScale: 1,
            foregroundColor: '#FFFFFFFF',
            verticalOffsetPct: 0
        });

        const hdrStyled = resolveVttRenderStyle(
            {
                dropShadow: 'uniform',
                fontSize: 'extralarge',
                textBackground: '#000000BF',
                textColor: '#FFFFFF'
            },
            {
                hdrDimming: true,
                isHdr: true,
                verticalOffsetPct: 15
            }
        );

        expect(hdrStyled).toStrictEqual({
            backgroundColor: '#000000BF',
            edgeColor: '#000000FF',
            edgeType: 'OUTLINE',
            fontFamily: 'sans-serif',
            fontScale: 1.4,
            foregroundColor: '#B8B8B8FF',
            verticalOffsetPct: 10
        });

        expect(
            resolveVttRenderStyle(null, { verticalOffsetPct: -25 })
                .verticalOffsetPct
        ).toBe(-10);

        expect(
            resolveVttRenderStyle(null, { verticalOffsetPct: Number.NaN })
                .verticalOffsetPct
        ).toBe(0);
    });
});
