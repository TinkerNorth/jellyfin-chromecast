import type { CastDeviceUiCapabilities } from '../../domain/capabilities';
import type { ReceiverViewModel } from '../../domain/state';

export interface DomRenderer {
    readonly dispose: (preserveShutdownCurtain?: boolean) => void;
    readonly getSubtitleCanvas: () => HTMLCanvasElement;
    readonly preloadImage: (
        url: string | null,
        signal?: AbortSignal
    ) => Promise<string | null>;
    readonly render: (viewModel: ReceiverViewModel) => void;
    readonly setDeviceUiCapabilities?: (caps: CastDeviceUiCapabilities) => void;
    readonly setDisplaySupported: (supported: boolean) => void;
}

export type DecodableImage = Readonly<{
    decode?: () => Promise<void>;
}>;

export type StatusChipAccent = 'amber' | 'frost' | 'green' | 'red' | 'violet';

export interface StatusChipSpec {
    readonly accent: StatusChipAccent;
    readonly text: string;
}

export interface DualLayerFaderOptions<T extends HTMLElement> {
    readonly activeClass: string;
    readonly applyValue: (layer: T, value: string) => void;
    readonly clearDelayMs: number;
    readonly clearValue: (layer: T) => void;
    readonly layers: readonly [T, T];
}

export interface DualLayerFader<T extends HTMLElement> {
    readonly clear: () => void;
    readonly dispose: (preserveDom: boolean) => void;
    readonly getActiveLayer: () => T | null;
    readonly setValue: (value: string) => void;
}

export interface ManagedLogoImage {
    readonly reset: () => void;
    readonly setSource: (url: string | null, alt: string) => boolean;
}

export interface ManagedPosterImage {
    readonly reset: () => void;
    readonly setSource: (url: string | null, alt: string) => void;
}

export interface RenderCache {
    readonly booleans: Map<string, boolean>;
    readonly lists: Map<string, readonly string[]>;
    readonly numbers: Map<string, number>;
    readonly strings: Map<string, string>;
}

export interface RendererElements {
    readonly audiobookAuthor: HTMLElement;
    readonly audiobookBackdrop: HTMLElement;
    readonly audiobookBufferingLabel: HTMLElement;
    readonly audiobookBufferingRow: HTMLElement;
    readonly audiobookChapterCard: HTMLElement;
    readonly audiobookChapterName: HTMLElement;
    readonly audiobookChapterProgress: HTMLElement;
    readonly audiobookContent: HTMLElement;
    readonly audiobookCover: HTMLElement;
    readonly audiobookDuration: HTMLElement;
    readonly audiobookPauseBadge: HTMLElement;
    readonly audiobookPill: HTMLElement;
    readonly audiobookPosition: HTMLElement;
    readonly audiobookProgress: HTMLProgressElement;
    readonly audiobookRemaining: HTMLElement;
    readonly audiobookSleepPill: HTMLElement;
    readonly audiobookSpeedPill: HTMLElement;
    readonly audiobookTitle: HTMLElement;
    readonly bootStage: HTMLElement;
    readonly bootStatus: HTMLElement;
    readonly browseShelf: HTMLElement;
    readonly browseShelfHeading: HTMLElement;
    readonly browseShelfItems: HTMLElement;
    readonly criticRating: HTMLElement;
    readonly criticRatingValue: HTMLElement;
    readonly detailContent: HTMLElement;
    readonly detailImage: HTMLElement;
    readonly detailLogo: HTMLElement;
    readonly detailsBackdropA: HTMLElement;
    readonly detailsBackdropB: HTMLElement;
    readonly detailsSkeleton: HTMLElement;
    readonly detailsSkeletonLabel: HTMLElement;
    readonly detailTagline: HTMLElement;
    readonly displayName: HTMLElement;
    readonly errorBreadcrumbs: HTMLElement;
    readonly errorCard: HTMLElement;
    readonly errorCountdown: HTMLElement;
    readonly errorGuidance: HTMLElement;
    readonly errorHeadline: HTMLElement;
    readonly errorItemChip: HTMLElement;
    readonly errorLoaderRow: HTMLElement;
    readonly errorScreen: HTMLElement;
    readonly errorSteps: HTMLElement;
    readonly errorTechFooter: HTMLElement;
    readonly errorToast: HTMLElement;
    readonly genres: HTMLElement;
    readonly liveTvBar: HTMLElement;
    readonly liveTvChannelName: HTMLElement;
    readonly liveTvChannelNumber: HTMLElement;
    readonly liveTvLiveDot: HTMLElement;
    readonly liveTvLivePill: HTMLElement;
    readonly liveTvLogo: HTMLImageElement;
    readonly liveTvLogoWrap: HTMLElement;
    readonly liveTvProgramTitle: HTMLElement;
    readonly liveTvProgressFill: HTMLElement;
    readonly liveTvProgressRow: HTMLElement;
    readonly liveTvTimeRange: HTMLElement;
    readonly loadingBackdrop: HTMLElement;
    readonly loadingBadges: HTMLElement;
    readonly loadingClearLogo: HTMLImageElement;
    readonly loadingMediaNoun: HTMLElement;
    readonly loadingPosterCard: HTMLElement;
    readonly loadingPosterImg: HTMLImageElement;
    readonly loadingRecoveryNote: HTMLElement;
    readonly loadingStatusLabel: HTMLElement;
    readonly loadingSubtitle: HTMLElement;
    readonly loadingTagline: HTMLElement;
    readonly loadingTitle: HTMLElement;
    readonly loadingTranscodeReason: HTMLElement;
    readonly mediaBadges: HTMLElement;
    readonly miscInfo: HTMLElement;
    readonly musicAlbum: HTMLElement;
    readonly musicArtist: HTMLElement;
    readonly musicBackdrop: HTMLElement;
    readonly musicBackdropAlt: HTMLElement;
    readonly musicBadge: HTMLElement;
    readonly musicBufferingLabel: HTMLElement;
    readonly musicBufferingRow: HTMLElement;
    readonly musicContent: HTMLElement;
    readonly musicCover: HTMLElement;
    readonly musicCoverAlt: HTMLElement;
    readonly musicDuration: HTMLElement;
    readonly musicLyricActive: HTMLElement;
    readonly musicLyricNext: HTMLElement;
    readonly musicLyricPrev: HTMLElement;
    readonly musicLyrics: HTMLElement;
    readonly musicPauseBadge: HTMLElement;
    readonly musicPausedPill: HTMLElement;
    readonly musicPosition: HTMLElement;
    readonly musicProgress: HTMLProgressElement;
    readonly musicQueueHeading: HTMLElement;
    readonly musicQueueList: HTMLElement;
    readonly musicQueuePanel: HTMLElement;
    readonly musicRepeatPill: HTMLElement;
    readonly musicSleepPill: HTMLElement;
    readonly musicTitle: HTMLElement;
    readonly musicTrackCounter: HTMLElement;
    readonly musicVisualizer: HTMLElement;
    readonly musicYear: HTMLElement;
    readonly osdToast: HTMLElement;
    readonly osdToastDetail: HTMLElement;
    readonly osdToastDot: HTMLElement;
    readonly osdToastLabel: HTMLElement;
    readonly osdToastSleepIcon: HTMLElement;
    readonly overview: HTMLElement;
    readonly pauseChapter: HTMLElement;
    readonly pauseChapters: HTMLElement;
    readonly pauseDimClock: HTMLElement;
    readonly pauseDimmerInner: HTMLElement;
    readonly pauseDimTitle: HTMLElement;
    readonly pauseDuration: HTMLElement;
    readonly pauseEndsAt: HTMLElement;
    readonly pauseHud: HTMLElement;
    readonly pauseLogo: HTMLImageElement;
    readonly pausePosition: HTMLElement;
    readonly pauseProgressFill: HTMLElement;
    readonly pauseProgressTrack: HTMLElement;
    readonly pauseRateBadge: HTMLElement;
    readonly pauseRemaining: HTMLElement;
    readonly pauseSleepBadge: HTMLElement;
    readonly pauseSubOffset: HTMLElement;
    readonly pauseSubtitle: HTMLElement;
    readonly pauseTimingRow: HTMLElement;
    readonly pauseTitle: HTMLElement;
    readonly pauseTranscodeReason: HTMLElement;
    readonly photoAlbum: HTMLElement;
    readonly photoBgA: HTMLElement;
    readonly photoBgB: HTMLElement;
    readonly photoCaptionBar: HTMLElement;
    readonly photoDate: HTMLElement;
    readonly photoFgA: HTMLImageElement;
    readonly photoFgB: HTMLImageElement;
    readonly photoIndex: HTMLElement;
    readonly photoStatePill: HTMLElement;
    readonly photoTitle: HTMLElement;
    readonly playedOk: HTMLElement;
    readonly playedValue: HTMLElement;
    readonly progressBar: HTMLProgressElement;
    readonly progressContainer: HTMLElement;
    readonly rebufferBadge: HTMLElement;
    readonly rebufferCapsule: HTMLElement;
    readonly rebufferLabel: HTMLElement;
    readonly rebufferScrim: HTMLElement;
    readonly rebufferSublabel: HTMLElement;
    readonly segmentToast: HTMLElement;
    readonly starRating: HTMLElement;
    readonly starRatingValue: HTMLElement;
    readonly statsBody: HTMLElement;
    readonly statsBreadcrumbs: HTMLElement;
    readonly statsOverlay: HTMLElement;
    readonly statusChip: HTMLElement;
    readonly statusChipText: HTMLElement;
    readonly subtitleCanvas: HTMLCanvasElement;
    readonly syncPlayBackdrop: HTMLElement;
    readonly syncPlayEyebrow: HTMLElement;
    readonly syncPlayGroupName: HTMLElement;
    readonly syncPlayItemPreview: HTMLElement;
    readonly syncPlayItemSubtitle: HTMLElement;
    readonly syncPlayItemTitle: HTMLElement;
    readonly syncPlayParticipants: HTMLElement;
    readonly syncPlayStatus: HTMLElement;
    readonly trickplayChapter: HTMLElement;
    readonly trickplayFooter: HTMLElement;
    readonly trickplayPreview: HTMLElement;
    readonly trickplayTime: HTMLElement;
    readonly upNextCountdown: HTMLElement;
    readonly upNextOverlay: HTMLElement;
    readonly upNextSubtitle: HTMLElement;
    readonly upNextThumb: HTMLElement;
    readonly upNextTitle: HTMLElement;
    readonly waitingBackdrop: HTMLElement;
    readonly waitingBackdropAlt: HTMLElement;
    readonly waitingClock: HTMLElement;
    readonly waitingContainer: HTMLElement;
    readonly waitingDate: HTMLElement;
    readonly waitingDescription: HTMLElement;
    readonly waitingLabel: HTMLElement;
    readonly waitingMeta: HTMLElement;
    readonly waitingReadyText: HTMLElement;
    readonly wsReconnectLabel: HTMLElement;
    readonly wsReconnectPill: HTMLElement;
}

export interface RendererFaders {
    readonly detailsBackdrop: DualLayerFader<HTMLElement>;
    readonly musicBackdrop: DualLayerFader<HTMLElement>;
    readonly musicCover: DualLayerFader<HTMLElement>;
    readonly photoBg: DualLayerFader<HTMLElement>;
    readonly photoFg: DualLayerFader<HTMLImageElement>;
    readonly waitingBackdrop: DualLayerFader<HTMLElement>;
}

export interface RendererImages {
    readonly liveTvLogo: ManagedLogoImage;
    readonly loadingClearLogo: ManagedLogoImage;
    readonly loadingPoster: ManagedPosterImage;
    readonly pauseLogo: ManagedLogoImage;
}

export interface RendererContext {
    readonly cache: RenderCache;
    readonly doc: Document;
    readonly elements: RendererElements;
    readonly faders: RendererFaders;
    readonly images: RendererImages;
}
