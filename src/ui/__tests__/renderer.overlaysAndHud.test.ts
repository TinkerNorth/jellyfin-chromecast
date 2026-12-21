// @vitest-environment happy-dom

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { SupportedLocale } from '../../domain/i18n';
import { TV_THEME_IDS, UI_SCALE_IDS } from '../../domain/preferences';
import type {
    OsdToastAccent,
    OsdToastState,
    ReceiverViewModel
} from '../../domain/state';
import { createDomRenderer } from '../renderer';
import {
    BASE_AUDIOBOOK,
    BASE_BROWSE_SHELF,
    BASE_DETAILS,
    BASE_ERROR,
    BASE_LIVE_TV,
    BASE_LOADING,
    BASE_MUSIC,
    BASE_OSD,
    BASE_PAUSE_HUD,
    BASE_PHOTO,
    BASE_REBUFFER,
    BASE_STATS,
    BASE_SYNCPLAY_LOBBY,
    BASE_TRICKPLAY,
    BASE_UP_NEXT,
    BASE_VM,
    cloneViewModel,
    getElement,
    getImageElement,
    mountIndexDom,
    requireHtmlElement
} from './rendererTestHelpers';

/**
 * Extract rendered label-value row pairs from `#stats-body`.
 * @param statsBody - Stats body container element.
 * @returns Array of [label, value] tuples.
 */
function readStatsRows(statsBody: HTMLElement): [string, string][] {
    const labels = Array.from(statsBody.querySelectorAll('.statsLabel'));
    const values = Array.from(statsBody.querySelectorAll('.statsValue'));

    return labels.map((label, idx) => [
        label.textContent,
        values[idx]?.textContent ?? ''
    ]);
}

describe('createDomRenderer — playback HUD, overlays, telemetry i18n, and caching', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(1_000_000);
        mountIndexDom(document);
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
    });

    test('renders playback Pause HUD, Live TV EPG bar, Rebuffer Capsule, Status Chip priority, and subtitle lift', () => {
        const renderer = createDomRenderer(document, true);
        const pauseHud = getElement('#pause-hud');
        const pauseLogo = getImageElement('#pause-logo');
        const liveTvBar = getElement('#livetv-bar');
        const liveTvLogo = getImageElement('#livetv-logo');
        const liveTvLogoWrap = getElement('.liveTvLogoWrap');
        const liveTvProgressRow = getElement('.liveTvProgressRow');
        const liveTvLivePill = getElement('#livetv-live-pill');
        const rebufferScrim = getElement('#rebuffer-scrim');
        const rebufferCapsule = getElement('#rebuffer-capsule');
        const statusChip = getElement('#status-chip');
        const statusChipText = getElement('#status-chip-text');

        renderer.render({
            ...BASE_VM,
            ambientClock: '22:15',
            cinemaIntroBanner: 'Cinema Intro · Up next: Dune',
            isMuted: true,
            liveTv: BASE_LIVE_TV,
            mode: 'playback',
            pauseHud: BASE_PAUSE_HUD,
            rebufferCapsule: BASE_REBUFFER
        });

        expect(
            getElement('#video-player').style.getPropertyValue(
                '--background-image'
            )
        ).toBe('');

        expect(pauseHud.classList.contains('d-none')).toBe(false);
        expect(pauseHud.classList.contains('is-dimmed')).toBe(false);
        expect(pauseLogo.classList.contains('d-none')).toBe(false);
        expect(pauseLogo.getAttribute('src')).toBe(
            'https://jf.local/pause-logo.png'
        );
        expect(getElement('#pause-title').textContent).toBe('Dune: Part Two');
        expect(getElement('#pause-subtitle').textContent).toBe('2024 • PG-13');
        expect(getElement('#pause-chapter').classList.contains('d-none')).toBe(
            false
        );
        expect(getElement('#pause-chapter').textContent).toBe(
            'Chapter 4: The Desert'
        );
        expect(
            getElement('#pause-rate-badge').classList.contains('d-none')
        ).toBe(false);
        expect(getElement('#pause-rate-badge').textContent).toBe('1.5x');
        expect(getElement('#pause-position').textContent).toBe('42:10');
        expect(getElement('#pause-progress-fill').style.width).toBe('25%');
        expect(getElement('#pause-duration').textContent).toBe('2:46:00');
        expect(getElement('#pause-dim-title').textContent).toBe(
            'Dune: Part Two'
        );
        expect(getElement('#pause-dim-clock').textContent).toBe('22:15');

        expect(liveTvBar.classList.contains('d-none')).toBe(false);
        expect(liveTvLogo.classList.contains('d-none')).toBe(false);
        expect(liveTvLogoWrap.classList.contains('d-none')).toBe(false);
        expect(liveTvProgressRow.classList.contains('d-none')).toBe(false);
        expect(liveTvLogo.getAttribute('src')).toBe(
            'https://jf.local/ch-logo.png'
        );
        expect(liveTvLivePill.querySelector('.liveDot')).not.toBeNull();
        expect(liveTvLivePill.textContent).toBe('LIVE');
        expect(
            getElement('#livetv-channel-number').classList.contains('d-none')
        ).toBe(false);
        expect(getElement('#livetv-channel-number').textContent).toBe('42');
        expect(getElement('#livetv-channel-name').textContent).toBe(
            'Discovery HD'
        );
        expect(getElement('#livetv-program-title').textContent).toBe(
            'Planet Earth III'
        );
        expect(getElement('#livetv-time-range').textContent).toBe(
            '20:00 – 21:00'
        );
        expect(getElement('#livetv-progress-fill').style.width).toBe('60%');

        expect(rebufferScrim.classList.contains('d-none')).toBe(false);
        expect(rebufferCapsule.classList.contains('capsule-frost')).toBe(true);
        expect(getElement('#rebuffer-badge').classList.contains('d-none')).toBe(
            true
        );
        expect(getElement('#rebuffer-label').textContent).toBe('Buffering…');
        expect(
            getElement('#rebuffer-sublabel').classList.contains('d-none')
        ).toBe(true);

        expect(statusChip.classList.contains('d-none')).toBe(false);
        expect(statusChip.classList.contains('chip-violet')).toBe(true);
        expect(statusChipText.textContent).toBe('Cinema Intro · Up next: Dune');

        pauseLogo.dispatchEvent(new Event('error'));
        expect(pauseLogo.classList.contains('d-none')).toBe(true);

        liveTvLogo.dispatchEvent(new Event('error'));
        expect(liveTvLogo.classList.contains('d-none')).toBe(true);
        expect(liveTvLogoWrap.classList.contains('d-none')).toBe(true);

        renderer.render({
            ...BASE_VM,
            cinemaIntroBanner: null,
            isMuted: true,
            liveTv: {
                ...BASE_LIVE_TV,
                channelLogoUrl: null,
                channelNumber: null,
                isLive: false,
                programProgressPercent: null,
                programTimeRange: ''
            },
            locale: 'fr',
            mode: 'playback',
            pauseHud: {
                ...BASE_PAUSE_HUD,
                chapterName: null,
                isDimmed: true,
                isLive: true,
                isSyncPlay: true,
                logoUrl: null,
                playbackRateLabel: null
            },
            rebufferCapsule: {
                accent: 'violet',
                badge: 'SYNCPLAY',
                label: 'Syncing…',
                sublabel: 'Waiting for host'
            }
        });
        expect(statusChip.classList.contains('d-none')).toBe(true);
        expect(pauseHud.classList.contains('is-dimmed')).toBe(true);
        expect(pauseLogo.classList.contains('d-none')).toBe(true);
        expect(getElement('#pause-chapter').classList.contains('d-none')).toBe(
            true
        );
        expect(
            getElement('#pause-rate-badge').classList.contains('d-none')
        ).toBe(true);
        expect(
            getElement('#pause-progress-track').classList.contains('d-none')
        ).toBe(true);
        expect(liveTvLogo.classList.contains('d-none')).toBe(true);
        expect(liveTvLogoWrap.classList.contains('d-none')).toBe(true);
        expect(liveTvProgressRow.classList.contains('d-none')).toBe(true);
        expect(liveTvLivePill.classList.contains('d-none')).toBe(true);
        expect(liveTvLivePill.textContent).toBe('DIRECT');
        expect(
            getElement('#livetv-channel-number').classList.contains('d-none')
        ).toBe(true);
        expect(getElement('#livetv-progress-fill').style.width).toBe('0%');
        expect(rebufferCapsule.classList.contains('capsule-violet')).toBe(true);
        expect(getElement('#rebuffer-badge').classList.contains('d-none')).toBe(
            false
        );
        expect(getElement('#rebuffer-badge').textContent).toBe('SYNCPLAY');
        expect(
            getElement('#rebuffer-sublabel').classList.contains('d-none')
        ).toBe(false);
        expect(getElement('#rebuffer-sublabel').textContent).toBe(
            'Waiting for host'
        );

        renderer.render({
            ...BASE_VM,
            cinemaIntroBanner: null,
            isMuted: true,
            liveTv: {
                ...BASE_LIVE_TV,
                channelLogoUrl: 'https://jf.local/ch-logo-2.png',
                programProgressPercent: null,
                programTimeRange: '21:00 – 22:00'
            },
            locale: 'fr',
            mode: 'playback',
            pauseHud: {
                ...BASE_PAUSE_HUD,
                isDimmed: false
            }
        });
        expect(statusChip.classList.contains('d-none')).toBe(false);
        expect(statusChip.classList.contains('chip-amber')).toBe(true);
        expect(statusChipText.textContent).toBe('Muet');
        expect(liveTvLogoWrap.classList.contains('d-none')).toBe(false);
        expect(liveTvProgressRow.classList.contains('d-none')).toBe(false);

        renderer.render({
            ...BASE_VM,
            isMuted: false,
            mode: 'playback',
            pauseHud: { ...BASE_PAUSE_HUD, isSyncPlay: true },
            rebufferCapsule: {
                accent: 'amber',
                badge: null,
                label: 'Optimizing stream…',
                sublabel: 'H.264 fallback'
            }
        });
        expect(statusChip.classList.contains('chip-violet')).toBe(true);
        expect(statusChipText.textContent).toBe('SyncPlay Active');
        expect(rebufferCapsule.classList.contains('capsule-amber')).toBe(true);

        renderer.render({
            ...BASE_VM,
            mode: 'playback',
            pauseHud: BASE_PAUSE_HUD
        });
        expect(statusChip.classList.contains('chip-frost')).toBe(true);
        expect(statusChipText.textContent).toBe('Paused');

        renderer.render({
            ...BASE_VM,
            liveTv: BASE_LIVE_TV,
            mode: 'playback',
            pauseHud: null
        });
        expect(statusChip.classList.contains('chip-red')).toBe(true);
        expect(statusChipText.textContent).toBe('LIVE');
        expect(document.body.classList.contains('hud-bottom-active')).toBe(
            true
        );

        renderer.render({
            ...BASE_VM,
            mode: 'playback',
            segmentToast: 'Skipped Intro'
        });
        expect(statusChip.classList.contains('d-none')).toBe(true);
        expect(document.body.classList.contains('hud-bottom-active')).toBe(
            true
        );

        renderer.render({
            ...BASE_VM,
            mode: 'playback',
            trickplay: BASE_TRICKPLAY
        });
        expect(document.body.classList.contains('hud-bottom-active')).toBe(
            true
        );

        renderer.render({
            ...BASE_VM,
            mode: 'playback',
            upNext: BASE_UP_NEXT
        });
        expect(document.body.classList.contains('hud-bottom-active')).toBe(
            true
        );

        renderer.render({
            ...BASE_VM,
            mode: 'playback'
        });
        expect(document.body.classList.contains('hud-bottom-active')).toBe(
            false
        );
        expect(pauseHud.classList.contains('d-none')).toBe(true);
        expect(liveTvBar.classList.contains('d-none')).toBe(true);
        expect(rebufferScrim.classList.contains('d-none')).toBe(true);
    });

    test('renders OSD toasts (all 5 accents), WebSocket reconnect pill, media badges, trickplay footer, Up Next locales, and Nord Telemetry Nerd Card', () => {
        const renderer = createDomRenderer(document, true);
        const osd = getElement('#osd-toast');
        const wsPill = getElement('#ws-reconnect-pill');
        const mediaBadges = getElement('#media-badges');
        const trickplay = getElement('#trickplay-preview');
        const trickplayFooter = getElement('#trickplay-footer');
        const trickplayTime = getElement('#trickplay-time');
        const trickplayChapter = getElement('#trickplay-chapter');
        const statsOverlay = getElement('#stats-overlay');

        const accents: readonly OsdToastAccent[] = [
            'frost',
            'amber',
            'green',
            'violet',
            'red'
        ];

        for (const accent of accents) {
            const osdToast: OsdToastState =
                accent === 'red'
                    ? {
                          accent,
                          expiresAtMs: BASE_OSD.expiresAtMs,
                          kind: BASE_OSD.kind,
                          label: BASE_OSD.label
                      }
                    : {
                          ...BASE_OSD,
                          accent
                      };

            renderer.render({
                ...BASE_VM,
                osdToast
            });
            expect(osd.classList.contains('d-none')).toBe(false);
            expect(osd.classList.contains(`osd-${accent}`)).toBe(true);
            expect(
                getElement('#osd-toast-detail').classList.contains('d-none')
            ).toBe(accent === 'red');
        }

        renderer.render({
            ...BASE_VM,
            locale: 'de',
            mediaBadges: ['4K', 'HDR10', 'HEVC', '<img src=x>'],
            mode: 'playback',
            osdToast: null,
            stats: BASE_STATS,
            trickplay: {
                ...BASE_TRICKPLAY,
                url: 'blob:https://jf.local/tile-0'
            },
            trickplayChapterName: 'Chapter 1: Arrakis',
            trickplayTimeLabel: '2:00',
            upNext: {
                ...BASE_UP_NEXT,
                artworkUrl: 'blob:https://jf.local/bad'
            },
            wsReconnecting: true
        });
        expect(osd.classList.contains('d-none')).toBe(true);
        expect(wsPill.classList.contains('d-none')).toBe(false);
        expect(getElement('#ws-reconnect-label').textContent).toBe(
            'Verbindung zu Jellyfin wird wiederhergestellt…'
        );

        expect(mediaBadges.classList.contains('d-none')).toBe(false);
        expect(mediaBadges.children).toHaveLength(4);
        expect(mediaBadges.children[0]?.className).toBe('mediaBadge is-accent');
        expect(mediaBadges.children[1]?.className).toBe('mediaBadge is-accent');
        expect(mediaBadges.children[2]?.className).toBe('mediaBadge');
        expect(mediaBadges.querySelectorAll('img')).toHaveLength(0);

        expect(trickplay.classList.contains('d-none')).toBe(false);
        expect(trickplay.style.backgroundImage).toBe(
            'url("blob:https://jf.local/tile-0")'
        );
        expect(trickplay.style.backgroundPosition).toBe('-320px -180px');
        expect(trickplay.style.width).toBe('320px');
        expect(trickplay.style.height).toBe('180px');
        expect(trickplayFooter.classList.contains('d-none')).toBe(false);
        expect(trickplayTime.textContent).toBe('2:00');
        expect(trickplayChapter.textContent).toBe('Chapter 1: Arrakis');

        expect(getElement('#up-next-thumb').style.backgroundImage).toBe('');
        expect(getElement('#up-next-countdown').textContent).toBe(
            'Als Nächstes in 15s'
        );

        expect(statsOverlay.classList.contains('d-none')).toBe(false);
        expect(statsOverlay.querySelector('.statsMethodBadge')?.className).toBe(
            'statsMethodBadge statsMethodDirect'
        );
        expect(statsOverlay.querySelector('.statsWarn')).toBeNull();
        expect(statsOverlay.querySelector('.statsDanger')).toBeNull();

        renderer.render({
            ...BASE_VM,
            locale: 'fr',
            mediaBadges: ['4K', 'DV', 'HEVC', '<img src=x>'],
            mode: 'playback',
            stats: {
                ...BASE_STATS,
                droppedFrames: '5 / 4800',
                playMethod: 'Transcode (Video codec)',
                stalls: '1'
            },
            trickplay: {
                ...BASE_TRICKPLAY,
                height: 240,
                offsetX: 640,
                width: 426
            },
            trickplayChapterName: null,
            trickplayTimeLabel: '4:00',
            upNext: BASE_UP_NEXT,
            wsReconnecting: false
        });
        expect(mediaBadges.children[1]?.textContent).toBe('DV');
        expect(mediaBadges.children[1]?.className).toBe('mediaBadge is-accent');
        expect(wsPill.classList.contains('d-none')).toBe(true);
        expect(trickplay.style.backgroundPosition).toBe('-640px -180px');
        expect(trickplay.style.width).toBe('426px');
        expect(trickplay.style.height).toBe('240px');
        expect(trickplayFooter.classList.contains('d-none')).toBe(false);
        expect(trickplayTime.classList.contains('d-none')).toBe(false);
        expect(trickplayChapter.classList.contains('d-none')).toBe(true);

        renderer.render({
            ...BASE_VM,
            locale: 'fr',
            mode: 'playback',
            stats: {
                ...BASE_STATS,
                droppedFrames: '5 / 4800',
                playMethod: 'Transcode (Video codec)',
                stalls: '1'
            },
            trickplay: BASE_TRICKPLAY,
            trickplayChapterName: null,
            trickplayTimeLabel: null,
            upNext: BASE_UP_NEXT,
            wsReconnecting: false
        });
        expect(trickplayFooter.classList.contains('d-none')).toBe(true);
        expect(getElement('#up-next-countdown').textContent).toBe(
            'À suivre dans 15s'
        );
        expect(statsOverlay.querySelector('.statsMethodBadge')?.className).toBe(
            'statsMethodBadge statsMethodTranscode'
        );
        expect(statsOverlay.querySelectorAll('.statsWarn')).toHaveLength(2);

        renderer.render({
            ...BASE_VM,
            locale: 'es',
            mode: 'playback',
            stats: {
                ...BASE_STATS,
                droppedFrames: '42 / 4800',
                playMethod: 'Unknown',
                stalls: '4'
            },
            trickplay: { ...BASE_TRICKPLAY, url: 'javascript:alert(1)' },
            upNext: BASE_UP_NEXT
        });
        expect(trickplay.classList.contains('d-none')).toBe(true);
        expect(getElement('#up-next-countdown').textContent).toBe(
            'A continuación en 15s'
        );
        expect(statsOverlay.querySelector('.statsMethodBadge')?.className).toBe(
            'statsMethodBadge'
        );
        expect(statsOverlay.querySelectorAll('.statsDanger')).toHaveLength(2);

        renderer.render({
            ...BASE_VM,
            mode: 'playback',
            stats: {
                ...BASE_STATS,
                droppedFrames: 'N/A',
                stalls: 'N/A'
            }
        });
        expect(statsOverlay.querySelector('.statsWarn')).toBeNull();
        expect(statsOverlay.querySelector('.statsDanger')).toBeNull();

        renderer.render({
            ...BASE_VM,
            mode: 'playback',
            stats: null
        });
        expect(statsOverlay.classList.contains('d-none')).toBe(true);
        expect(getElement('#stats-body').children).toHaveLength(0);
        expect(
            getElement('#stats-breadcrumbs').classList.contains('d-none')
        ).toBe(true);
    });

    test('renders localized Nord Telemetry Nerd Card across all 4 locales and re-renders immediately when locale changes', () => {
        const renderer = createDomRenderer(document, true);
        const statsBody = getElement('#stats-body');
        const statsWithSync = {
            ...BASE_STATS,
            subtitleSync: '+0.4s'
        };
        const expectations: readonly Readonly<{
            bitrateValue: string;
            locale: SupportedLocale;
            rows: readonly [string, string][];
            title: string;
        }>[] = [
            {
                bitrateValue: '12.4 Mbps (Live: 18.2 Mbps)',
                locale: 'en',
                rows: [
                    ['Video', 'HEVC • HDR10 • 3840×2160'],
                    ['Audio', 'EAC3 • MP4'],
                    ['Bitrate', '12.4 Mbps (Live: 18.2 Mbps)'],
                    ['TV Output', '3840×2160 • HDR • Surround'],
                    ['Dropped', '0 / 4800'],
                    ['Stalls', '0'],
                    ['Subtitle', 'English'],
                    ['Subtitle Sync', '+0.4s']
                ],
                title: 'Playback Telemetry'
            },
            {
                bitrateValue: '12.4 Mbps (Live: 18.2 Mbps)',
                locale: 'de',
                rows: [
                    ['Video', 'HEVC • HDR10 • 3840×2160'],
                    ['Audio', 'EAC3 • MP4'],
                    ['Bitrate', '12.4 Mbps (Live: 18.2 Mbps)'],
                    ['TV-Ausgabe', '3840×2160 • HDR • Surround'],
                    ['Verworfen', '0 / 4800'],
                    ['Aussetzer', '0'],
                    ['Untertitel', 'English'],
                    ['Untertitel-Sync', '+0.4s']
                ],
                title: 'Wiedergabe-Telemetrie'
            },
            {
                bitrateValue: '12.4 Mbps (En vivo: 18.2 Mbps)',
                locale: 'es',
                rows: [
                    ['Video', 'HEVC • HDR10 • 3840×2160'],
                    ['Audio', 'EAC3 • MP4'],
                    ['Tasa de bits', '12.4 Mbps (En vivo: 18.2 Mbps)'],
                    ['Salida TV', '3840×2160 • HDR • Surround'],
                    ['Perdidos', '0 / 4800'],
                    ['Pausas', '0'],
                    ['Subtítulos', 'English'],
                    ['Sincronía subt.', '+0.4s']
                ],
                title: 'Telemetría de reproducción'
            },
            {
                bitrateValue: '12.4 Mbps (Direct : 18.2 Mbps)',
                locale: 'fr',
                rows: [
                    ['Vidéo', 'HEVC • HDR10 • 3840×2160'],
                    ['Audio', 'EAC3 • MP4'],
                    ['Débit', '12.4 Mbps (Direct : 18.2 Mbps)'],
                    ['Sortie TV', '3840×2160 • HDR • Surround'],
                    ['Ignorées', '0 / 4800'],
                    ['Blocages', '0'],
                    ['Sous-titres', 'English'],
                    ['Synchro sous-titres', '+0.4s']
                ],
                title: 'Télémétrie de lecture'
            }
        ];

        const replaceChildrenSpy = vi.spyOn(statsBody, 'replaceChildren');

        for (const expected of expectations) {
            replaceChildrenSpy.mockClear();

            renderer.render({
                ...BASE_VM,
                locale: expected.locale,
                mode: 'playback',
                stats: statsWithSync
            });
            expect(replaceChildrenSpy).toHaveBeenCalledTimes(1);
            expect(statsBody.querySelector('.statsTitle')?.textContent).toBe(
                expected.title
            );
            expect(readStatsRows(statsBody)).toEqual(expected.rows);
            expect(readStatsRows(statsBody)[2]?.[1]).toBe(
                expected.bitrateValue
            );

            // Same locale and identical stats snapshot skips redundant rebuild
            renderer.render({
                ...BASE_VM,
                locale: expected.locale,
                mode: 'playback',
                stats: { ...statsWithSync }
            });
            expect(replaceChildrenSpy).toHaveBeenCalledTimes(1);
        }

        // Switching back to English without subtitleSync removes the 8th row cleanly
        renderer.render({
            ...BASE_VM,
            locale: 'en',
            mode: 'playback',
            stats: BASE_STATS
        });
        expect(statsBody.querySelector('.statsTitle')?.textContent).toBe(
            'Playback Telemetry'
        );
        expect(readStatsRows(statsBody)).toHaveLength(7);
    });

    test('renders plain-English transcode reason chips in Stage 4 loading and Pause HUD and resets on dispose', () => {
        const renderer = createDomRenderer(document, true);
        const loadingChip = getElement('#loading-transcode-reason');
        const pauseChip = getElement('#pause-transcode-reason');

        expect(loadingChip.getAttribute('dir')).toBe('auto');
        expect(pauseChip.getAttribute('dir')).toBe('auto');
        expect(loadingChip.classList.contains('transcodeReasonChip')).toBe(
            true
        );
        expect(pauseChip.classList.contains('transcodeReasonChip')).toBe(true);

        renderer.render({
            ...BASE_VM,
            loading: {
                ...BASE_LOADING,
                transcodeReasonLabel: 'Transcoding audio: DTS → AAC'
            },
            mode: 'loading'
        });
        expect(loadingChip.classList.contains('d-none')).toBe(false);
        expect(loadingChip.textContent).toBe('Transcoding audio: DTS → AAC');

        renderer.render({
            ...BASE_VM,
            loading: {
                ...BASE_LOADING,
                transcodeReasonLabel: null
            },
            mode: 'loading'
        });
        expect(loadingChip.classList.contains('d-none')).toBe(true);
        expect(loadingChip.textContent).toBe('');

        renderer.render({
            ...BASE_VM,
            loading: {
                ...BASE_LOADING,
                transcodeReasonLabel: 'Remuxing container to HLS'
            },
            mode: 'loading'
        });
        expect(loadingChip.classList.contains('d-none')).toBe(false);

        renderer.render({
            ...BASE_VM,
            loading: null,
            mode: 'waiting'
        });
        expect(loadingChip.classList.contains('d-none')).toBe(true);
        expect(loadingChip.textContent).toBe('');

        renderer.render({
            ...BASE_VM,
            mode: 'playback',
            pauseHud: {
                ...BASE_PAUSE_HUD,
                transcodeReasonLabel: 'Transcoding video: unsupported codec'
            }
        });
        expect(pauseChip.classList.contains('d-none')).toBe(false);
        expect(pauseChip.textContent).toBe(
            'Transcoding video: unsupported codec'
        );

        renderer.render({
            ...BASE_VM,
            mode: 'playback',
            pauseHud: {
                ...BASE_PAUSE_HUD,
                transcodeReasonLabel: null
            }
        });
        expect(pauseChip.classList.contains('d-none')).toBe(true);
        expect(pauseChip.textContent).toBe('');

        renderer.render({
            ...BASE_VM,
            loading: {
                ...BASE_LOADING,
                transcodeReasonLabel: 'Transcoding audio'
            },
            mode: 'playback',
            pauseHud: {
                ...BASE_PAUSE_HUD,
                transcodeReasonLabel: 'Transcoding audio'
            }
        });
        expect(pauseChip.classList.contains('d-none')).toBe(false);

        renderer.render({
            ...BASE_VM,
            mode: 'playback',
            pauseHud: null
        });
        expect(pauseChip.classList.contains('d-none')).toBe(true);

        renderer.render({
            ...BASE_VM,
            loading: {
                ...BASE_LOADING,
                transcodeReasonLabel: 'Transcoding audio'
            },
            mode: 'loading',
            pauseHud: {
                ...BASE_PAUSE_HUD,
                transcodeReasonLabel: 'Transcoding audio'
            }
        });
        renderer.dispose();
        expect(loadingChip.classList.contains('d-none')).toBe(true);
        expect(loadingChip.textContent).toBe('');
        expect(pauseChip.classList.contains('d-none')).toBe(true);
        expect(pauseChip.textContent).toBe('');
    });

    test('renders live subtitle sync offset badge in Pause HUD and Subtitle Sync row in Nerd Stats', () => {
        const renderer = createDomRenderer(document, true);
        const subOffset = getElement('#pause-sub-offset');
        const statsBody = getElement('#stats-body');

        expect(subOffset.getAttribute('dir')).toBe('auto');
        expect(subOffset.classList.contains('pauseMetaBadge')).toBe(true);

        renderer.render({
            ...BASE_VM,
            mode: 'playback',
            pauseHud: {
                ...BASE_PAUSE_HUD,
                subtitleOffsetLabel: 'Subtitles +0.5s'
            },
            stats: {
                ...BASE_STATS,
                subtitleSync: '+0.5s'
            }
        });
        expect(subOffset.classList.contains('d-none')).toBe(false);
        expect(subOffset.textContent).toBe('Subtitles +0.5s');
        expect(readStatsRows(statsBody)).toContainEqual([
            'Subtitle Sync',
            '+0.5s'
        ]);

        renderer.render({
            ...BASE_VM,
            mode: 'playback',
            pauseHud: {
                ...BASE_PAUSE_HUD,
                subtitleOffsetLabel: 'Subtitles -1.2s'
            },
            stats: {
                ...BASE_STATS,
                subtitleSync: '-1.2s'
            }
        });
        expect(subOffset.textContent).toBe('Subtitles -1.2s');
        expect(readStatsRows(statsBody)).toContainEqual([
            'Subtitle Sync',
            '-1.2s'
        ]);

        renderer.render({
            ...BASE_VM,
            mode: 'playback',
            pauseHud: {
                ...BASE_PAUSE_HUD,
                subtitleOffsetLabel: null
            },
            stats: {
                ...BASE_STATS
            }
        });
        expect(subOffset.classList.contains('d-none')).toBe(true);
        expect(subOffset.textContent).toBe('');
        expect(
            readStatsRows(statsBody).some(
                ([label]) => label === 'Subtitle Sync'
            )
        ).toBe(false);

        renderer.render({
            ...BASE_VM,
            mode: 'playback',
            pauseHud: {
                ...BASE_PAUSE_HUD,
                subtitleOffsetLabel: 'Subtitles +0.2s'
            }
        });
        expect(subOffset.classList.contains('d-none')).toBe(false);

        renderer.dispose();
        expect(subOffset.classList.contains('d-none')).toBe(true);
        expect(subOffset.textContent).toBe('');
    });

    test('renders ambient date beneath ambient clock only when non-null in clock modes and resets on dispose', () => {
        const renderer = createDomRenderer(document, true);
        const waitingDate = getElement('#waiting-date');

        expect(waitingDate.getAttribute('dir')).toBe('auto');
        expect(waitingDate.classList.contains('waitingDate')).toBe(true);
        expect(waitingDate.parentElement?.id).toBe('waiting-clock-wrap');

        renderer.render({
            ...BASE_VM,
            ambientClock: '21:45',
            ambientDate: 'Sun, Dec 20',
            mode: 'waiting'
        });
        expect(waitingDate.classList.contains('d-none')).toBe(false);
        expect(waitingDate.textContent).toBe('Sun, Dec 20');

        renderer.render({
            ...BASE_VM,
            ambientClock: '21:46',
            ambientDate: 'Sun, Dec 20',
            mode: 'music',
            music: BASE_MUSIC
        });
        expect(waitingDate.classList.contains('d-none')).toBe(false);
        expect(waitingDate.textContent).toBe('Sun, Dec 20');

        renderer.render({
            ...BASE_VM,
            ambientClock: '21:47',
            ambientDate: 'Sun, Dec 20',
            audiobook: BASE_AUDIOBOOK,
            mode: 'audiobook'
        });
        expect(waitingDate.classList.contains('d-none')).toBe(false);
        expect(waitingDate.textContent).toBe('Sun, Dec 20');

        renderer.render({
            ...BASE_VM,
            ambientClock: '21:47',
            ambientDate: 'Sun, Dec 20',
            mode: 'playback'
        });
        expect(waitingDate.classList.contains('d-none')).toBe(true);
        expect(waitingDate.textContent).toBe('');

        renderer.render({
            ...BASE_VM,
            ambientClock: '',
            ambientDate: 'Sun, Dec 20',
            mode: 'waiting'
        });
        expect(waitingDate.classList.contains('d-none')).toBe(true);
        expect(waitingDate.textContent).toBe('');

        renderer.render({
            ...BASE_VM,
            ambientClock: '21:48',
            ambientDate: null,
            mode: 'waiting'
        });
        expect(waitingDate.classList.contains('d-none')).toBe(true);

        renderer.render({
            ...BASE_VM,
            ambientClock: '21:48',
            ambientDate: 'Sun, Dec 20',
            mode: 'waiting'
        });
        expect(waitingDate.classList.contains('d-none')).toBe(false);

        renderer.dispose();
        expect(waitingDate.classList.contains('d-none')).toBe(true);
        expect(waitingDate.textContent).toBe('');
    });

    test('validates, deduplicates, applies, clears, and disposes customAccentHex cleanly', () => {
        const renderer = createDomRenderer(document, true);
        const setPropSpy = vi.spyOn(document.body.style, 'setProperty');
        const removePropSpy = vi.spyOn(document.body.style, 'removeProperty');

        renderer.render({
            ...BASE_VM,
            customAccentHex: ''
        });
        expect(setPropSpy).not.toHaveBeenCalled();
        expect(removePropSpy).not.toHaveBeenCalled();
        expect(document.body.style.getPropertyValue('--tn-accent')).toBe('');
        expect(document.body.style.getPropertyValue('--tn-frost')).toBe('');

        renderer.render({
            ...BASE_VM,
            customAccentHex: '  #d08770  '
        });
        expect(document.body.style.getPropertyValue('--tn-accent')).toBe(
            '#D08770'
        );
        expect(document.body.style.getPropertyValue('--tn-frost')).toBe(
            '#D08770'
        );
        expect(document.body.style.getPropertyValue('--tn-frost-hi')).toBe(
            '#D08770'
        );
        expect(document.body.style.getPropertyValue('--tn-progress-end')).toBe(
            '#D08770'
        );
        expect(
            document.body.style.getPropertyValue('--tn-progress-start')
        ).toBe('rgb(150 97 81)');
        expect(document.body.style.getPropertyValue('--tn-border')).toBe(
            'rgb(208 135 112 / 32%)'
        );
        expect(document.body.style.getPropertyValue('--tn-border-strong')).toBe(
            'rgb(208 135 112 / 58%)'
        );
        expect(document.body.style.getPropertyValue('--tn-accent-glow')).toBe(
            'rgb(208 135 112 / 45%)'
        );

        setPropSpy.mockClear();
        removePropSpy.mockClear();

        renderer.render({
            ...BASE_VM,
            customAccentHex: '#D08770'
        });
        expect(setPropSpy).not.toHaveBeenCalled();
        expect(removePropSpy).not.toHaveBeenCalled();

        renderer.render({
            ...BASE_VM,
            customAccentHex: 'not-a-hex; background: red'
        });
        expect(document.body.style.getPropertyValue('--tn-accent')).toBe('');
        expect(document.body.style.getPropertyValue('--tn-frost')).toBe('');
        expect(document.body.style.getPropertyValue('--tn-border')).toBe('');
        expect(document.body.style.getPropertyValue('--tn-border-strong')).toBe(
            ''
        );
        expect(document.body.style.getPropertyValue('--tn-accent-glow')).toBe(
            ''
        );
        expect(
            document.body.style.getPropertyValue('--tn-progress-start')
        ).toBe('');
        expect(document.body.style.getPropertyValue('--tn-progress-end')).toBe(
            ''
        );

        renderer.render({
            ...BASE_VM,
            customAccentHex: '#A3BE8C',
            tvTheme: 'jellyfin'
        });
        expect(document.body.dataset['theme']).toBe('jellyfin');
        expect(document.body.style.getPropertyValue('--tn-accent')).toBe(
            '#A3BE8C'
        );

        renderer.render({
            ...BASE_VM,
            customAccentHex: '',
            tvTheme: 'jellyfin'
        });
        expect(document.body.dataset['theme']).toBe('jellyfin');
        expect(document.body.style.getPropertyValue('--tn-accent')).toBe('');
        expect(document.body.style.getPropertyValue('--tn-frost')).toBe('');

        renderer.render({
            ...BASE_VM,
            customAccentHex: '#B48EAD'
        });
        expect(document.body.style.getPropertyValue('--tn-accent')).toBe(
            '#B48EAD'
        );

        renderer.dispose(true);
        expect(document.body.style.getPropertyValue('--tn-accent')).toBe(
            '#B48EAD'
        );

        renderer.dispose(false);
        expect(document.body.style.getPropertyValue('--tn-accent')).toBe('');
        expect(document.body.style.getPropertyValue('--tn-frost')).toBe('');
    });

    test('syncs all 4 TV themes, 3 UI scales, and ambient minimal mode with deduplication and dispose reset', () => {
        const renderer = createDomRenderer(document, true);

        for (const tvTheme of TV_THEME_IDS) {
            renderer.render({
                ...BASE_VM,
                tvTheme
            });
            expect(document.body.dataset['theme']).toBe(tvTheme);
        }

        for (const uiScale of UI_SCALE_IDS) {
            renderer.render({
                ...BASE_VM,
                uiScale
            });
            expect(document.body.dataset['scale']).toBe(uiScale);
        }

        renderer.render({
            ...BASE_VM,
            ambientMinimalMode: true,
            mode: 'waiting'
        });
        expect(document.body.classList.contains('is-ambient-minimal')).toBe(
            true
        );

        renderer.render({
            ...BASE_VM,
            ambientMinimalMode: false,
            mode: 'waiting'
        });
        expect(document.body.classList.contains('is-ambient-minimal')).toBe(
            false
        );

        renderer.dispose();
        expect(document.body.dataset['theme']).toBe('nord');
        expect(document.body.dataset['scale']).toBe('standard');
        expect(document.body.classList.contains('is-ambient-minimal')).toBe(
            false
        );
    });

    test('renders enriched Pause HUD: emblem, Rich vs Minimal style, chapter ticks, ends-at/remaining, and sleep badge', () => {
        const renderer = createDomRenderer(document, true);
        const pauseHud = getElement('#pause-hud');
        const pauseChapters = getElement('#pause-chapters');
        const pauseEndsAt = getElement('#pause-ends-at');
        const pauseRemaining = getElement('#pause-remaining');
        const pauseTimingRow = getElement('#pause-timing-row');
        const pauseSleepBadge = getElement('#pause-sleep-badge');

        expect(document.getElementById('pause-emblem')).not.toBeNull();

        renderer.render({
            ...BASE_VM,
            mode: 'playback',
            pauseHud: {
                ...BASE_PAUSE_HUD,
                sleepTimerLabel: 'Sleep in 30m',
                style: 'rich'
            }
        });
        expect(pauseHud.classList.contains('is-minimal')).toBe(false);
        expect(pauseChapters.classList.contains('d-none')).toBe(false);
        expect(pauseChapters.children).toHaveLength(3);
        expect(pauseChapters.children[0]?.className).toBe('pauseChapterTick');
        expect(requireHtmlElement(pauseChapters.children[0]).style.left).toBe(
            '10%'
        );
        expect(requireHtmlElement(pauseChapters.children[0]).title).toBe(
            'Prologue'
        );
        expect(pauseChapters.children[1]?.className).toBe(
            'pauseChapterTick is-active'
        );
        expect(requireHtmlElement(pauseChapters.children[2]).title).toBe('');
        expect(pauseEndsAt.classList.contains('d-none')).toBe(false);
        expect(pauseEndsAt.textContent).toBe('Ends at 11:42 PM');
        expect(pauseRemaining.classList.contains('d-none')).toBe(false);
        expect(pauseRemaining.textContent).toBe('-2:03:50');
        expect(pauseTimingRow.classList.contains('d-none')).toBe(false);
        expect(pauseSleepBadge.classList.contains('d-none')).toBe(false);
        expect(pauseSleepBadge.textContent).toBe('Sleep in 30m');

        renderer.render({
            ...BASE_VM,
            mode: 'playback',
            pauseHud: {
                ...BASE_PAUSE_HUD,
                endsAtLabel: '',
                remainingLabel: '-08:14',
                sleepTimerLabel: null,
                style: 'minimal'
            }
        });
        expect(pauseHud.classList.contains('is-minimal')).toBe(true);
        expect(pauseEndsAt.classList.contains('d-none')).toBe(true);
        expect(pauseRemaining.classList.contains('d-none')).toBe(false);
        expect(pauseTimingRow.classList.contains('d-none')).toBe(false);
        expect(pauseSleepBadge.classList.contains('d-none')).toBe(true);

        renderer.render({
            ...BASE_VM,
            mode: 'playback',
            pauseHud: {
                ...BASE_PAUSE_HUD,
                endsAtLabel: '',
                isLive: true,
                remainingLabel: ''
            }
        });
        expect(pauseChapters.classList.contains('d-none')).toBe(true);
        expect(pauseChapters.children).toHaveLength(0);
        expect(pauseTimingRow.classList.contains('d-none')).toBe(true);

        renderer.render({
            ...BASE_VM,
            mode: 'playback',
            pauseHud: null
        });
        expect(pauseHud.classList.contains('is-minimal')).toBe(false);
        expect(pauseChapters.classList.contains('d-none')).toBe(true);
        expect(pauseTimingRow.classList.contains('d-none')).toBe(true);
        expect(pauseSleepBadge.classList.contains('d-none')).toBe(true);
    });

    test('renders diagnostics breadcrumbs in stats and error overlays and renders sleep OSD toast cleanly', () => {
        const renderer = createDomRenderer(document, true);
        const statsBreadcrumbs = getElement('#stats-breadcrumbs');
        const errorBreadcrumbs = getElement('#error-breadcrumbs');
        const osd = getElement('#osd-toast');
        const osdDot = getElement('#osd-toast-dot');
        const osdSleepIcon = getElement('#osd-toast-sleep-icon');

        renderer.render({
            ...BASE_VM,
            breadcrumbs: ['12:00:01 play', '12:00:03 <img src=x>'],
            locale: 'fr',
            mode: 'playback',
            osdToast: {
                accent: 'violet',
                detail: '30m',
                expiresAtMs: 50_000,
                kind: 'sleep',
                label: 'Sleep in 30m'
            },
            stats: BASE_STATS
        });
        expect(statsBreadcrumbs.classList.contains('d-none')).toBe(false);
        expect(
            statsBreadcrumbs.querySelector('.breadcrumbsHeading')?.textContent
        ).toBe('Événements récents');
        expect(
            statsBreadcrumbs.querySelectorAll('.breadcrumbItem')
        ).toHaveLength(2);
        expect(statsBreadcrumbs.querySelectorAll('img')).toHaveLength(0);
        expect(
            statsBreadcrumbs.querySelectorAll('.breadcrumbItem')[1]?.textContent
        ).toBe('12:00:03 <img src=x>');

        expect(osd.dataset['kind']).toBe('sleep');
        expect(osdDot.classList.contains('d-none')).toBe(true);
        expect(osdSleepIcon.classList.contains('d-none')).toBe(false);

        renderer.render({
            ...BASE_VM,
            breadcrumbs: [],
            mode: 'playback',
            osdToast: BASE_OSD,
            stats: BASE_STATS
        });
        expect(statsBreadcrumbs.classList.contains('d-none')).toBe(true);
        expect(statsBreadcrumbs.children).toHaveLength(0);
        expect(osd.dataset['kind']).toBe('subtitle');
        expect(osdDot.classList.contains('d-none')).toBe(false);
        expect(osdSleepIcon.classList.contains('d-none')).toBe(true);

        renderer.render({
            ...BASE_VM,
            breadcrumbs: ['12:01:00 network_retry'],
            mode: 'error',
            osdToast: null,
            recoveryError: BASE_ERROR
        });
        expect(osd.dataset['kind']).toBeUndefined();
        expect(errorBreadcrumbs.classList.contains('d-none')).toBe(false);
        expect(
            errorBreadcrumbs.querySelectorAll('.breadcrumbItem')
        ).toHaveLength(1);

        renderer.render({
            ...BASE_VM,
            breadcrumbs: [],
            mode: 'error',
            recoveryError: BASE_ERROR
        });
        expect(errorBreadcrumbs.classList.contains('d-none')).toBe(true);
        expect(errorBreadcrumbs.children).toHaveLength(0);
    });

    test('performs zero redundant DOM writes on repeated renders with cloned identical view models', () => {
        const renderer = createDomRenderer(document, true);
        const fullVm: ReceiverViewModel = {
            ...BASE_VM,
            ambientDate: 'Sun, Dec 20',
            ambientMinimalMode: true,
            audiobook: BASE_AUDIOBOOK,
            boot: { stage: 'starting', statusLabel: 'Starting up…' },
            breadcrumbs: ['12:00:00 ready', '12:00:01 play'],
            browseShelf: BASE_BROWSE_SHELF,
            customAccentHex: '#D08770',
            details: BASE_DETAILS,
            hasClientSubtitle: true,
            liveTv: BASE_LIVE_TV,
            loading: {
                ...BASE_LOADING,
                transcodeReasonLabel: 'Transcoding audio: DTS → AAC'
            },
            lyricsFontSize: 'large',
            mediaBadges: ['4K', 'HDR10'],
            mode: 'details',
            music: { ...BASE_MUSIC, lyrics: null },
            osdToast: BASE_OSD,
            pauseHud: {
                ...BASE_PAUSE_HUD,
                sleepTimerLabel: 'Sleep in 15m',
                subtitleOffsetLabel: 'Subtitles +0.5s',
                transcodeReasonLabel: 'Transcoding audio: DTS → AAC'
            },
            photo: BASE_PHOTO,
            rebufferCapsule: BASE_REBUFFER,
            segmentToast: 'Skipped Intro',
            sleepTimerLabel: 'Sleep in 15m',
            stats: {
                ...BASE_STATS,
                subtitleSync: '+0.5s'
            },
            subtitleOffsetMs: 500,
            syncPlayLobby: BASE_SYNCPLAY_LOBBY,
            trickplay: BASE_TRICKPLAY,
            trickplayChapterName: 'Prologue',
            trickplayTimeLabel: '2:00',
            tvTheme: 'oled',
            uiScale: 'large',
            upNext: BASE_UP_NEXT,
            wsReconnecting: true
        };

        renderer.render(fullVm);

        const bodyToggleSpy = vi.spyOn(document.body.classList, 'toggle');
        const bodyStyleSetSpy = vi.spyOn(document.body.style, 'setProperty');
        const bodyStyleRemoveSpy = vi.spyOn(
            document.body.style,
            'removeProperty'
        );
        const videoSetPropSpy = vi.spyOn(
            getElement('#video-player').style,
            'setProperty'
        );
        const mediaBadgesSpy = vi.spyOn(
            getElement('#media-badges'),
            'replaceChildren'
        );
        const musicQueueSpy = vi.spyOn(
            getElement('#music-queue-list'),
            'replaceChildren'
        );
        const participantsSpy = vi.spyOn(
            getElement('#syncplay-participants'),
            'replaceChildren'
        );
        const statsSpy = vi.spyOn(getElement('#stats-body'), 'replaceChildren');
        const statsBreadcrumbsSpy = vi.spyOn(
            getElement('#stats-breadcrumbs'),
            'replaceChildren'
        );
        const pauseChaptersSpy = vi.spyOn(
            getElement('#pause-chapters'),
            'replaceChildren'
        );
        const loadingBadgesSpy = vi.spyOn(
            getElement('#loading-badges'),
            'replaceChildren'
        );
        const liveTvPillSpy = vi.spyOn(
            getElement('#livetv-live-pill'),
            'replaceChildren'
        );
        const trickplayBgSpy = vi.spyOn(
            getElement('#trickplay-preview').style,
            'setProperty'
        );
        const pauseTitleSpy = vi.spyOn(
            getElement('#pause-title'),
            'textContent',
            'set'
        );
        const photoTitleSpy = vi.spyOn(
            getElement('#photo-title'),
            'textContent',
            'set'
        );

        renderer.render(cloneViewModel(fullVm));
        renderer.render(cloneViewModel(fullVm));

        expect(bodyToggleSpy).not.toHaveBeenCalled();
        expect(bodyStyleSetSpy).not.toHaveBeenCalled();
        expect(bodyStyleRemoveSpy).not.toHaveBeenCalled();
        expect(videoSetPropSpy).not.toHaveBeenCalled();
        expect(mediaBadgesSpy).not.toHaveBeenCalled();
        expect(musicQueueSpy).not.toHaveBeenCalled();
        expect(participantsSpy).not.toHaveBeenCalled();
        expect(statsSpy).not.toHaveBeenCalled();
        expect(statsBreadcrumbsSpy).not.toHaveBeenCalled();
        expect(pauseChaptersSpy).not.toHaveBeenCalled();
        expect(loadingBadgesSpy).not.toHaveBeenCalled();
        expect(liveTvPillSpy).not.toHaveBeenCalled();
        expect(trickplayBgSpy).not.toHaveBeenCalled();
        expect(pauseTitleSpy).not.toHaveBeenCalled();
        expect(photoTitleSpy).not.toHaveBeenCalled();

        renderer.render({
            ...cloneViewModel(fullVm),
            browseShelf: BASE_BROWSE_SHELF,
            mode: 'waiting'
        });

        const browseShelfSpy = vi.spyOn(
            getElement('#browse-shelf-items'),
            'replaceChildren'
        );

        renderer.render({
            ...cloneViewModel(fullVm),
            browseShelf: BASE_BROWSE_SHELF,
            mode: 'waiting'
        });
        expect(browseShelfSpy).not.toHaveBeenCalled();

        renderer.render({
            ...cloneViewModel(fullVm),
            mode: 'error',
            recoveryError: BASE_ERROR
        });

        const errorStepsSpy = vi.spyOn(
            getElement('#error-steps'),
            'replaceChildren'
        );
        const errorBreadcrumbsSpy = vi.spyOn(
            getElement('#error-breadcrumbs'),
            'replaceChildren'
        );

        renderer.render({
            ...cloneViewModel(fullVm),
            mode: 'error',
            recoveryError: BASE_ERROR
        });
        expect(errorStepsSpy).not.toHaveBeenCalled();
        expect(errorBreadcrumbsSpy).not.toHaveBeenCalled();
    });

    test('dispose clears all DOM state, cancels pending crossfade cleanup timers, and resets cache', () => {
        const renderer = createDomRenderer(document, true);
        const waitingA = getElement('#waiting-container-backdrop');
        const waitingB = getElement('#waiting-backdrop-alt');

        renderer.render({
            ...BASE_VM,
            waiting: {
                imageUrl: 'https://jf.local/w1.jpg',
                label: 'Label',
                title: 'First'
            }
        });
        renderer.render({
            ...BASE_VM,
            waiting: {
                imageUrl: 'https://jf.local/w2.jpg',
                label: 'Label',
                title: 'Second'
            }
        });
        expect(waitingA.style.backgroundImage).toBe(
            'url("https://jf.local/w1.jpg")'
        );

        renderer.render({
            ...BASE_VM,
            audiobook: BASE_AUDIOBOOK,
            details: BASE_DETAILS,
            hasClientSubtitle: true,
            liveTv: BASE_LIVE_TV,
            loaderStyle: 'dual-swap',
            loading: BASE_LOADING,
            mediaBadges: ['4K'],
            mode: 'playback',
            music: BASE_MUSIC,
            osdToast: BASE_OSD,
            pauseHud: BASE_PAUSE_HUD,
            photo: BASE_PHOTO,
            rebufferCapsule: BASE_REBUFFER,
            segmentToast: 'Skipped Intro',
            stats: BASE_STATS,
            syncPlayLobby: BASE_SYNCPLAY_LOBBY,
            trickplay: BASE_TRICKPLAY,
            trickplayChapterName: 'Opening',
            trickplayTimeLabel: '2:00',
            upNext: BASE_UP_NEXT,
            wsReconnecting: true
        });

        renderer.dispose();

        expect(document.body.className).toBe('waiting');
        expect(document.body.classList.contains('has-client-subtitle')).toBe(
            false
        );
        expect(document.body.dataset['loader']).toBe('shimmer-nord');
        expect(waitingA.style.backgroundImage).toBe('');
        expect(waitingB.style.backgroundImage).toBe('');
        expect(
            getElement('#video-player').style.getPropertyValue(
                '--background-image'
            )
        ).toBe('');
        expect(getElement('#pause-hud').classList.contains('d-none')).toBe(
            true
        );
        expect(getElement('#livetv-bar').classList.contains('d-none')).toBe(
            true
        );
        expect(getElement('#rebuffer-scrim').classList.contains('d-none')).toBe(
            true
        );
        expect(getElement('#osd-toast').classList.contains('d-none')).toBe(
            true
        );
        expect(
            getElement('#ws-reconnect-pill').classList.contains('d-none')
        ).toBe(true);
        expect(getElement('#stats-overlay').classList.contains('d-none')).toBe(
            true
        );
        expect(
            getElement('#trickplay-preview').classList.contains('d-none')
        ).toBe(true);
        expect(
            getElement('#up-next-overlay').classList.contains('d-none')
        ).toBe(true);
        expect(
            getElement('#livetv-live-pill').querySelector('.liveDot')
        ).not.toBeNull();

        renderer.render({
            ...BASE_VM,
            waiting: {
                imageUrl: 'https://jf.local/w-after-dispose.jpg',
                label: 'Restored',
                title: 'After Dispose'
            }
        });
        vi.advanceTimersByTime(5000);
        expect(waitingA.style.backgroundImage).toBe(
            'url("https://jf.local/w-after-dispose.jpg")'
        );
        expect(getElement('#waiting-label').textContent).toBe('Restored');

        renderer.render({
            ...BASE_VM,
            mode: 'photo',
            photo: BASE_PHOTO
        });
        renderer.render({
            ...BASE_VM,
            isShuttingDown: true,
            liveTv: BASE_LIVE_TV,
            loading: BASE_LOADING,
            mode: 'photo',
            pauseHud: BASE_PAUSE_HUD,
            photo: {
                ...BASE_PHOTO,
                imageUrl: 'https://jf.local/photo-2.jpg'
            }
        });
        expect(document.body.classList.contains('photo')).toBe(true);
        expect(document.body.classList.contains('is-shutting-down')).toBe(true);
        expect(getImageElement('#photo-fg-a').getAttribute('src')).toBe(
            'https://jf.local/photo-1.jpg'
        );

        renderer.dispose(true);

        expect(document.body.classList.contains('photo')).toBe(true);
        expect(document.body.classList.contains('is-shutting-down')).toBe(true);
        expect(document.body.className).not.toBe('waiting');

        const posterCard = getElement('#loading-poster-card');
        const posterImg = getImageElement('#loading-poster-img');
        const clearLogo = getImageElement('#loading-clearlogo');
        const pauseLogo = getImageElement('#pause-logo');
        const liveTvLogo = getImageElement('#livetv-logo');

        posterImg.dispatchEvent(new Event('load'));
        clearLogo.dispatchEvent(new Event('error'));
        pauseLogo.dispatchEvent(new Event('error'));
        liveTvLogo.dispatchEvent(new Event('error'));
        expect(posterCard.classList.contains('has-poster')).toBe(false);
        expect(posterImg.classList.contains('is-loaded')).toBe(false);
        expect(clearLogo.classList.contains('d-none')).toBe(false);
        expect(pauseLogo.classList.contains('d-none')).toBe(false);
        expect(liveTvLogo.classList.contains('d-none')).toBe(false);

        vi.advanceTimersByTime(5000);
        expect(document.body.classList.contains('is-shutting-down')).toBe(true);
        expect(getImageElement('#photo-fg-a').getAttribute('src')).toBe(
            'https://jf.local/photo-1.jpg'
        );

        renderer.dispose(false);
        expect(document.body.className).toBe('waiting');
        expect(document.body.classList.contains('is-shutting-down')).toBe(
            false
        );
        expect(getImageElement('#photo-fg-a').getAttribute('src')).toBeNull();
    });

    test('stops hidden OLED orbit animations, hides inactive boot/waiting containers, preserves capability classes on dispose, and maintains pause slider ARIA', () => {
        const renderer = createDomRenderer(document, true);
        const bootStage = getElement('#boot-stage');
        const waitingContainer = getElement('#waiting-container');
        const waitingMeta = getElement('#waiting-meta');
        const pauseDimmerInner = getElement('.pauseDimmerInner');
        const pauseTrack = getElement('#pause-progress-track');

        expect(pauseTrack.getAttribute('role')).toBe('slider');
        expect(pauseTrack.getAttribute('aria-valuemin')).toBe('0');
        expect(pauseTrack.getAttribute('aria-valuemax')).toBe('100');
        expect(pauseTrack.getAttribute('aria-valuenow')).toBe('0');

        // Boot mode: #boot-stage visible, #waiting-container hidden, hidden OLED orbits off
        renderer.render({
            ...BASE_VM,
            boot: { stage: 'starting', statusLabel: 'Starting up…' },
            mode: 'boot'
        });
        expect(bootStage.classList.contains('d-none')).toBe(false);
        expect(waitingContainer.classList.contains('d-none')).toBe(true);
        expect(waitingMeta.classList.contains('oled-orbit')).toBe(false);
        expect(pauseDimmerInner.classList.contains('oled-orbit')).toBe(false);

        // Branded idle waiting: #boot-stage visible, #waiting-container hidden, waitingMeta orbit off
        renderer.render({
            ...BASE_VM,
            mode: 'waiting',
            showAmbientFanart: false
        });
        expect(bootStage.classList.contains('d-none')).toBe(false);
        expect(waitingContainer.classList.contains('d-none')).toBe(true);
        expect(waitingMeta.classList.contains('oled-orbit')).toBe(false);

        // Ambient fanart waiting: #boot-stage hidden, #waiting-container visible, waitingMeta orbit active
        renderer.render({
            ...BASE_VM,
            ambientMinimalMode: false,
            mode: 'waiting',
            showAmbientFanart: true
        });
        expect(bootStage.classList.contains('d-none')).toBe(true);
        expect(waitingContainer.classList.contains('d-none')).toBe(false);
        expect(waitingMeta.classList.contains('oled-orbit')).toBe(true);

        // Ambient minimal mode stops #waiting-meta oled-orbit while keeping container visible
        renderer.render({
            ...BASE_VM,
            ambientMinimalMode: true,
            mode: 'waiting',
            showAmbientFanart: true
        });
        expect(bootStage.classList.contains('d-none')).toBe(true);
        expect(waitingContainer.classList.contains('d-none')).toBe(false);
        expect(waitingMeta.classList.contains('oled-orbit')).toBe(false);

        // Playback paused (not dimmed): both boot/waiting hidden, dimmer orbit off, slider aria-valuenow synced
        renderer.render({
            ...BASE_VM,
            mode: 'playback',
            pauseHud: {
                ...BASE_PAUSE_HUD,
                isDimmed: false,
                progressPercent: 42.4
            }
        });
        expect(bootStage.classList.contains('d-none')).toBe(true);
        expect(waitingContainer.classList.contains('d-none')).toBe(true);
        expect(waitingMeta.classList.contains('oled-orbit')).toBe(false);
        expect(pauseDimmerInner.classList.contains('oled-orbit')).toBe(false);
        expect(pauseTrack.getAttribute('aria-valuenow')).toBe('42');

        const ariaSpy = vi.spyOn(pauseTrack, 'setAttribute');

        renderer.render({
            ...BASE_VM,
            mode: 'playback',
            pauseHud: {
                ...BASE_PAUSE_HUD,
                isDimmed: false,
                progressPercent: 42.4
            }
        });
        expect(ariaSpy).not.toHaveBeenCalled();

        // Pause dimmer engaged: .pauseDimmerInner activates oled-orbit
        renderer.render({
            ...BASE_VM,
            mode: 'playback',
            pauseHud: {
                ...BASE_PAUSE_HUD,
                isDimmed: true,
                progressPercent: 42.4
            }
        });
        expect(pauseDimmerInner.classList.contains('oled-orbit')).toBe(true);

        // Live TV pause resets slider aria-valuenow to 0
        renderer.render({
            ...BASE_VM,
            mode: 'playback',
            pauseHud: {
                ...BASE_PAUSE_HUD,
                isDimmed: false,
                isLive: true,
                progressPercent: 75
            }
        });
        expect(pauseDimmerInner.classList.contains('oled-orbit')).toBe(false);
        expect(pauseTrack.getAttribute('aria-valuenow')).toBe('0');

        // Capability classes survive dispose(false) while playback/mode classes are cleared
        renderer.setDeviceUiCapabilities?.({
            castLiteOnly: true,
            dpadInputSupported: true,
            touchInputSupported: true
        });
        renderer.render({
            ...BASE_VM,
            hasClientSubtitle: true,
            mode: 'playback',
            pauseHud: {
                ...BASE_PAUSE_HUD,
                isDimmed: true,
                progressPercent: 60
            }
        });
        expect(pauseTrack.getAttribute('aria-valuenow')).toBe('60');
        expect(pauseDimmerInner.classList.contains('oled-orbit')).toBe(true);

        renderer.dispose(false);
        expect(document.body.classList.contains('waiting')).toBe(true);
        expect(document.body.classList.contains('playback')).toBe(false);
        expect(document.body.classList.contains('is-paused')).toBe(false);
        expect(document.body.classList.contains('is-dimmed')).toBe(false);
        expect(document.body.classList.contains('has-client-subtitle')).toBe(
            false
        );
        expect(document.body.classList.contains('is-lite')).toBe(true);
        expect(document.body.classList.contains('is-touch')).toBe(true);
        expect(document.body.classList.contains('is-dpad')).toBe(true);
        expect(bootStage.classList.contains('d-none')).toBe(true);
        expect(waitingContainer.classList.contains('d-none')).toBe(true);
        expect(waitingMeta.classList.contains('oled-orbit')).toBe(false);
        expect(pauseDimmerInner.classList.contains('oled-orbit')).toBe(false);
        expect(pauseTrack.getAttribute('aria-valuenow')).toBe('0');
    });
});
