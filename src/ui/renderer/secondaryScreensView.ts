import type { PlaybackStatsSummary } from '../../domain/formatting';
import { t, type SupportedLocale } from '../../domain/i18n';
import type { RecoveryErrorState } from '../../domain/recoveryErrors';
import type { ReceiverViewModel } from '../../domain/state';
import {
    EMPTY_STRING_LIST,
    ERROR_ACCENT_CLASSES,
    ERROR_KIND_CLASS_MAP
} from './constants';
import {
    areStringListsEqual,
    renderBreadcrumbsList,
    setBackground,
    setExclusive,
    setText,
    setVisible
} from './domHelpers';
import type { RendererContext } from './types';

const LEADING_INT_RE = /^\d+/;
const DROPPED_FRAMES_WARN = 1;
const DROPPED_FRAMES_DANGER = 30;
const STALLS_WARN = 1;
const STALLS_DANGER = 3;

/**
 * Format the localized countdown text for a RecoveryErrorState card from pure viewModel countdown seconds.
 * @param error - Active RecoveryErrorState.
 * @param locale - Active SupportedLocale.
 * @param errorCountdownSec - Pre-derived remaining countdown seconds, or null when no countdown is active.
 * @returns Localized countdown message or empty string when no countdown applies.
 */
function formatErrorCountdown(
    error: RecoveryErrorState,
    locale: SupportedLocale,
    errorCountdownSec: number | null
): string {
    if (errorCountdownSec === null) {
        return '';
    }

    if (
        error.nextRetryAtMs !== undefined &&
        error.retryAttempt !== undefined &&
        error.maxRetries !== undefined
    ) {
        return t('retryingIn', locale, {
            attempt: error.retryAttempt,
            max: error.maxRetries,
            seconds: errorCountdownSec
        });
    }

    if (error.skipNextAtMs !== undefined) {
        return t('skippingNextIn', locale, { seconds: errorCountdownSec });
    }

    if (error.autoReturnAtMs !== undefined) {
        return t('returningToAmbient', locale, { seconds: errorCountdownSec });
    }

    return '';
}

/**
 * Resolve optional severity highlight class ('statsWarn' | 'statsDanger' | '') for a numeric telemetry metric.
 * @param rawValue - Formatted telemetry metric string (e.g. '0', '2 / 4800', 'N/A').
 * @param warnThreshold - Minimum leading integer to trigger amber warning styling.
 * @param dangerThreshold - Minimum leading integer to trigger red danger styling.
 * @returns CSS modifier class name or empty string.
 */
function resolveMetricSeverityClass(
    rawValue: string,
    warnThreshold: number,
    dangerThreshold: number
): string {
    const match = LEADING_INT_RE.exec(rawValue.trim());

    if (match === null) {
        return '';
    }

    const count = Number(match[0]);

    if (count >= dangerThreshold) {
        return 'statsDanger';
    }

    if (count >= warnThreshold) {
        return 'statsWarn';
    }

    return '';
}

/**
 * Resolve the play-method pill class list for the Nord Telemetry Nerd Card header.
 * @param playMethod - Formatted play method string.
 * @returns Space-separated CSS class string for the method badge.
 */
function resolveStatsMethodBadgeClass(playMethod: string): string {
    const normalized = playMethod.trim().toLowerCase();

    if (normalized.startsWith('direct')) {
        return 'statsMethodBadge statsMethodDirect';
    }

    if (normalized.startsWith('transcode')) {
        return 'statsMethodBadge statsMethodTranscode';
    }

    return 'statsMethodBadge';
}

/**
 * Build a deterministic cache signature for a PlaybackStatsSummary snapshot and locale.
 * @param stats - Active PlaybackStatsSummary.
 * @param locale - Active SupportedLocale.
 * @returns Joined cache key string.
 */
function serializeStatsSignature(
    stats: PlaybackStatsSummary,
    locale: SupportedLocale
): string {
    return [
        locale,
        stats.playMethod,
        stats.videoCodec,
        stats.hdrRange,
        stats.resolution,
        stats.audioCodec,
        stats.container,
        stats.bitrateMbps,
        stats.liveBitrateMbps,
        stats.tvOutput,
        stats.droppedFrames,
        stats.stalls,
        stats.subtitle,
        stats.subtitleSync ?? ''
    ].join('\0');
}

/**
 * Build structured Nord Telemetry Nerd Card DOM nodes using safe createElement and textContent.
 * @param doc - Target Document.
 * @param container - Target `#stats-body` container.
 * @param stats - Active PlaybackStatsSummary.
 * @param locale - Active SupportedLocale.
 */
function buildStatsCardDom(
    doc: Document,
    container: HTMLElement,
    stats: PlaybackStatsSummary,
    locale: SupportedLocale
): void {
    const header = doc.createElement('div');
    const title = doc.createElement('span');
    const methodBadge = doc.createElement('span');

    header.className = 'statsHeader';
    title.className = 'statsTitle';
    title.textContent = t('statsTitle', locale);
    methodBadge.className = resolveStatsMethodBadgeClass(stats.playMethod);
    methodBadge.textContent = stats.playMethod;
    header.append(title, methodBadge);

    const grid = doc.createElement('div');

    grid.className = 'statsGrid';

    const rows: (readonly [string, string, string])[] = [
        [
            t('statsLabelVideo', locale),
            `${stats.videoCodec} • ${stats.hdrRange} • ${stats.resolution}`,
            ''
        ],
        [
            t('statsLabelAudio', locale),
            `${stats.audioCodec} • ${stats.container}`,
            ''
        ],
        [
            t('statsLabelBitrate', locale),
            t('statsBitrateValue', locale, {
                bitrate: stats.bitrateMbps,
                live: stats.liveBitrateMbps
            }),
            ''
        ],
        [t('statsLabelTvOutput', locale), stats.tvOutput, ''],
        [
            t('statsLabelDropped', locale),
            stats.droppedFrames,
            resolveMetricSeverityClass(
                stats.droppedFrames,
                DROPPED_FRAMES_WARN,
                DROPPED_FRAMES_DANGER
            )
        ],
        [
            t('statsLabelStalls', locale),
            stats.stalls,
            resolveMetricSeverityClass(stats.stalls, STALLS_WARN, STALLS_DANGER)
        ],
        [t('statsLabelSubtitle', locale), stats.subtitle, '']
    ];
    const subtitleSync = stats.subtitleSync ?? '';

    if (subtitleSync.length > 0) {
        rows.push([t('statsLabelSubtitleSync', locale), subtitleSync, '']);
    }

    for (const [labelText, valueText, severityClass] of rows) {
        const labelEl = doc.createElement('span');
        const valueEl = doc.createElement('span');

        labelEl.className = 'statsLabel';
        labelEl.textContent = labelText;
        valueEl.className =
            severityClass.length > 0
                ? `statsValue ${severityClass}`
                : 'statsValue';
        valueEl.textContent = valueText;
        grid.append(labelEl, valueEl);
    }

    container.replaceChildren(header, grid);
}

/**
 * Project the SyncPlay Watch Party Lobby screen.
 * @param ctx - RendererContext.
 * @param viewModel - Active ReceiverViewModel.
 */
export function renderSyncPlayLobby(
    ctx: RendererContext,
    viewModel: ReceiverViewModel
): void {
    const { syncPlayLobby } = viewModel;

    if (syncPlayLobby === null) {
        setBackground(
            ctx,
            'syncPlayBackdropCss',
            ctx.elements.syncPlayBackdrop,
            null
        );

        return;
    }

    setBackground(
        ctx,
        'syncPlayBackdropCss',
        ctx.elements.syncPlayBackdrop,
        syncPlayLobby.backdropUrl
    );
    setText(
        ctx,
        'syncPlayEyebrow',
        ctx.elements.syncPlayEyebrow,
        `SyncPlay · ${t('syncPlayLobbyTitle', viewModel.locale)}`
    );
    setText(
        ctx,
        'syncPlayGroupName',
        ctx.elements.syncPlayGroupName,
        syncPlayLobby.groupName
    );

    if (
        !areStringListsEqual(
            ctx.cache.lists.get('syncPlayParticipants'),
            syncPlayLobby.participants
        )
    ) {
        ctx.elements.syncPlayParticipants.replaceChildren();

        for (const participant of syncPlayLobby.participants) {
            const chip = ctx.doc.createElement('span');

            chip.className = 'syncPlayParticipant';
            chip.textContent = participant;
            ctx.elements.syncPlayParticipants.append(chip);
        }

        ctx.cache.lists.set('syncPlayParticipants', [
            ...syncPlayLobby.participants
        ]);
    }

    setVisible(
        ctx,
        'syncPlayParticipantsVisible',
        ctx.elements.syncPlayParticipants,
        syncPlayLobby.participants.length > 0
    );

    const itemTitle = syncPlayLobby.itemTitle ?? '';

    setVisible(
        ctx,
        'syncPlayItemPreviewVisible',
        ctx.elements.syncPlayItemPreview,
        itemTitle.length > 0
    );
    setText(
        ctx,
        'syncPlayItemTitle',
        ctx.elements.syncPlayItemTitle,
        itemTitle
    );
    setText(
        ctx,
        'syncPlayItemSubtitle',
        ctx.elements.syncPlayItemSubtitle,
        syncPlayLobby.itemSubtitle
    );
    setText(
        ctx,
        'syncPlayStatus',
        ctx.elements.syncPlayStatus,
        syncPlayLobby.statusLabel
    );
}

/**
 * Project the structured recovery error screen.
 * @param ctx - RendererContext.
 * @param viewModel - Active ReceiverViewModel.
 */
export function renderErrorUi(
    ctx: RendererContext,
    viewModel: ReceiverViewModel
): void {
    const { recoveryError } = viewModel;

    if (viewModel.mode !== 'error' || recoveryError === null) {
        return;
    }

    const accentClass = ERROR_KIND_CLASS_MAP[recoveryError.kind];

    setExclusive(
        ctx,
        'errorScreenAccent',
        ctx.elements.errorScreen,
        ERROR_ACCENT_CLASSES,
        accentClass
    );
    setExclusive(
        ctx,
        'errorCardAccent',
        ctx.elements.errorCard,
        ERROR_ACCENT_CLASSES,
        accentClass
    );

    const itemTitle = recoveryError.itemTitle ?? '';

    setText(ctx, 'errorItemChip', ctx.elements.errorItemChip, itemTitle);
    setVisible(
        ctx,
        'errorItemChipVisible',
        ctx.elements.errorItemChip,
        itemTitle.length > 0
    );
    setText(
        ctx,
        'errorHeadline',
        ctx.elements.errorHeadline,
        recoveryError.headline
    );
    setText(
        ctx,
        'errorGuidance',
        ctx.elements.errorGuidance,
        recoveryError.guidance
    );

    const steps = recoveryError.steps ?? EMPTY_STRING_LIST;

    if (!areStringListsEqual(ctx.cache.lists.get('errorSteps'), steps)) {
        ctx.elements.errorSteps.replaceChildren();

        for (const step of steps) {
            const li = ctx.doc.createElement('li');

            li.textContent = step;
            ctx.elements.errorSteps.append(li);
        }

        ctx.cache.lists.set('errorSteps', [...steps]);
    }

    setVisible(
        ctx,
        'errorStepsVisible',
        ctx.elements.errorSteps,
        steps.length > 0
    );

    const countdownText = formatErrorCountdown(
        recoveryError,
        viewModel.locale,
        viewModel.errorCountdownSec
    );

    setText(ctx, 'errorCountdown', ctx.elements.errorCountdown, countdownText);
    setVisible(
        ctx,
        'errorLoaderRowVisible',
        ctx.elements.errorLoaderRow,
        countdownText.length > 0
    );
    renderBreadcrumbsList(
        ctx,
        'errorBreadcrumbs',
        ctx.elements.errorBreadcrumbs,
        viewModel.breadcrumbs,
        viewModel.locale
    );
    setText(
        ctx,
        'errorTechFooter',
        ctx.elements.errorTechFooter,
        recoveryError.techCode
    );
    setVisible(
        ctx,
        'errorTechFooterVisible',
        ctx.elements.errorTechFooter,
        recoveryError.techCode.length > 0
    );
}

/**
 * Project the Nord Telemetry Nerd Card overlay and its diagnostic breadcrumbs list.
 * @param ctx - RendererContext.
 * @param viewModel - Active ReceiverViewModel.
 */
export function renderStatsOverlay(
    ctx: RendererContext,
    viewModel: ReceiverViewModel
): void {
    if (viewModel.stats !== null) {
        const signature = serializeStatsSignature(
            viewModel.stats,
            viewModel.locale
        );

        if (ctx.cache.strings.get('statsSignature') !== signature) {
            buildStatsCardDom(
                ctx.doc,
                ctx.elements.statsBody,
                viewModel.stats,
                viewModel.locale
            );
            ctx.cache.strings.set('statsSignature', signature);
        }

        renderBreadcrumbsList(
            ctx,
            'statsBreadcrumbs',
            ctx.elements.statsBreadcrumbs,
            viewModel.breadcrumbs,
            viewModel.locale
        );
        setVisible(ctx, 'statsVisible', ctx.elements.statsOverlay, true);

        return;
    }

    if (ctx.cache.strings.get('statsSignature') !== '') {
        ctx.elements.statsBody.replaceChildren();
        ctx.cache.strings.set('statsSignature', '');
    }

    renderBreadcrumbsList(
        ctx,
        'statsBreadcrumbs',
        ctx.elements.statsBreadcrumbs,
        EMPTY_STRING_LIST,
        viewModel.locale
    );
    setVisible(ctx, 'statsVisible', ctx.elements.statsOverlay, false);
}
