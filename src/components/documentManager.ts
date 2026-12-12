import type { BaseItemDto } from '@jellyfin/sdk/lib/generated-client';
import { getItemsApi, getUserLibraryApi } from '@jellyfin/sdk/lib/utils/api';
import { GenerationGate } from '../playback/generationGate';
import { AppStatus } from '../types/appStatus';
import {
    formatDisplayName,
    formatMiscInfo,
    resolveBackdropImageUrl,
    resolveCriticVerdict,
    resolveLogoImageUrl,
    resolvePlayedIndicator,
    resolvePrimaryImageUrl,
    resolveProgressBarState
} from '../ui/itemFormatting';
import {
    deriveViewState,
    type OverlayIntent,
    type ReceiverViewState
} from '../ui/viewState';
import { JellyfinApi } from './jellyfinApi';
import { hasVideoSupport } from './codecSupportHelper';

const createJellyfinImageUrl = (
    itemId: string,
    imageType: string,
    imageTag: string
): string => JellyfinApi.createImageUrl(itemId, imageType, imageTag);

// eslint-disable-next-line @typescript-eslint/no-extraneous-class
export abstract class DocumentManager {
    private static backdropPeriodMs = 30000;
    private static backdropTimer: number | null = null;
    private static readonly overlayGate = new GenerationGate();
    private static overlayIntent: OverlayIntent = 'waiting';
    private static status: AppStatus = AppStatus.Waiting;

    /**
     * Hide the document body on audio-only Cast devices to save resources.
     */
    public static initialize(): void {
        if (!hasVideoSupport()) {
            document.body.style.display = 'none';
        }
    }

    /**
     * Cancel any in-flight details or backdrop fetches so stale overlays cannot overwrite playback.
     */
    public static cancelPendingOverlays(): void {
        this.overlayGate.cancel();
    }

    /**
     * Project player and loading state into the active DOM view state.
     * @param playerState - Current CAF PlayerState.
     * @param isLoading - Whether a media load request is in flight.
     * @returns Derived immutable ReceiverViewState.
     */
    public static syncViewState(
        playerState: framework.messages.PlayerState,
        isLoading: boolean
    ): ReceiverViewState {
        const viewState = deriveViewState({
            isLoading,
            overlayIntent: this.overlayIntent,
            playerState
        });

        if (viewState.mode === 'playback') {
            this.clearBackdropInterval();
        }

        const nextStatus =
            viewState.mode === 'playback'
                ? AppStatus.Playback
                : viewState.mode === 'details'
                  ? AppStatus.Details
                  : AppStatus.Waiting;

        this.applyStatus(nextStatus);

        return viewState;
    }

    /**
     * Update the idle overlay intent and apply it if currently idle.
     * @param intent - Desired overlay when player is idle.
     * @param playerState - Current CAF PlayerState.
     * @param isLoading - Whether a load is currently in flight.
     * @returns Derived immutable ReceiverViewState.
     */
    public static setOverlayIntent(
        intent: OverlayIntent,
        playerState: framework.messages.PlayerState,
        isLoading: boolean
    ): ReceiverViewState {
        this.overlayIntent = intent;

        return this.syncViewState(playerState, isLoading);
    }

    /**
     * Set the active view status directly, updating overlay intent accordingly.
     * @param status - Target AppStatus.
     */
    public static setAppStatus(status: AppStatus): void {
        if (status === AppStatus.Waiting) {
            this.overlayIntent = 'waiting';
        } else if (status === AppStatus.Details) {
            this.overlayIntent = 'details';
        } else {
            this.clearBackdropInterval();
        }

        this.applyStatus(status);
    }

    /**
     * Get the current status of the receiver UI.
     * @returns Active AppStatus.
     */
    public static getAppStatus(): AppStatus {
        return this.status;
    }

    /**
     * Apply the CSS state class to document.body.
     * @param status - Target AppStatus.
     */
    private static applyStatus(status: AppStatus): void {
        this.status = status;
        document.body.className = status;
    }

    /**
     * Set the background image for an HTML element.
     * @param element - Target element.
     * @param src - Image URL or null to clear.
     */
    private static setBackgroundImage(
        element: HTMLElement,
        src: string | null
    ): void {
        element.style.backgroundImage = src ? `url("${src}")` : '';
    }

    /**
     * Preload an image URL, resolving to null if loading fails.
     * @param src - Image URL or null.
     * @returns Promise resolving to the URL on load, or null on failure.
     */
    private static preloadImage(src: string | null): Promise<string | null> {
        if (!src) {
            return Promise.resolve(null);
        }

        return new Promise((resolve) => {
            const preload = new Image();

            preload.addEventListener('load', () => {
                resolve(src);
            });
            preload.addEventListener('error', () => {
                resolve(null);
            });
            preload.src = src;
        });
    }

    /**
     * Render details for a browsed library item when the receiver is idle.
     * @param item - Jellyfin item to display.
     * @param existingGeneration - Optional active overlay generation token.
     * @returns Promise resolving after images preload and rendering is scheduled.
     */
    public static async showItem(
        item: BaseItemDto,
        existingGeneration?: number
    ): Promise<void> {
        if (!hasVideoSupport()) {
            return;
        }

        const generation =
            existingGeneration ?? this.overlayGate.begin().generation;

        this.clearBackdropTimerOnly();

        const urls = await Promise.all([
            this.getWaitingBackdropUrl(item),
            this.preloadImage(
                resolvePrimaryImageUrl(item, createJellyfinImageUrl)
            ),
            this.preloadImage(resolveLogoImageUrl(item, createJellyfinImageUrl))
        ]);

        if (!this.overlayGate.isCurrent(generation)) {
            return;
        }

        requestAnimationFrame(() => {
            if (!this.overlayGate.isCurrent(generation)) {
                return;
            }

            this.renderItemDetails(item, urls);
        });
    }

    /**
     * Commit preloaded artwork and formatted metadata into the details DOM elements.
     * @param item - Jellyfin item to display.
     * @param urls - Preloaded backdrop, primary poster, and logo URLs.
     */
    private static renderItemDetails(
        item: BaseItemDto,
        urls: readonly [string | null, string | null, string | null]
    ): void {
        this.setWaitingBackdrop(urls[0], item);
        this.setDetailImage(urls[1]);
        this.setLogo(urls[2]);

        this.querySelector('.overview').textContent = item.Overview ?? '';
        this.querySelector('.genres').textContent =
            item.Genres?.join(' / ') ?? '';
        this.querySelector('.displayName').textContent =
            formatDisplayName(item);
        this.getElementById('miscInfo').textContent = formatMiscInfo(item);
        this.setRating(item);
        this.applyPlayedIndicator(item);
        this.applyProgressBar(item);

        const playerState =
            window.playerManager?.getPlayerState() ??
            cast.framework.messages.PlayerState.IDLE;

        this.setOverlayIntent('details', playerState, false);
    }

    /**
     * Apply the derived played/unplayed badge state to the DOM.
     * @param item - Jellyfin item.
     */
    private static applyPlayedIndicator(item: BaseItemDto): void {
        const playedIndicatorOk = this.getElementById('played-indicator-ok');
        const playedIndicatorValue = this.getElementById(
            'played-indicator-value'
        );
        const indicator = resolvePlayedIndicator(item);

        switch (indicator.kind) {
            case 'played':
                this.setVisibility(playedIndicatorValue, false);
                this.setVisibility(playedIndicatorOk, true);
                break;
            case 'count':
                playedIndicatorValue.textContent = indicator.count.toString();
                this.setVisibility(playedIndicatorValue, true);
                this.setVisibility(playedIndicatorOk, false);
                break;
            case 'hidden':
                this.setVisibility(playedIndicatorValue, false);
                this.setVisibility(playedIndicatorOk, false);
                break;
        }
    }

    /**
     * Apply the derived progress bar state to the DOM.
     * @param item - Jellyfin item.
     */
    private static applyProgressBar(item: BaseItemDto): void {
        const state = resolveProgressBarState(item);
        const container = this.querySelector('.detailImageProgressContainer');
        const progress = this.querySelector(
            '.itemProgressBar'
        ) as HTMLProgressElement;

        this.setVisibility(container, state.visible);
        progress.value = state.percentage;
    }

    /**
     * Look up an item by ID and render its details page.
     * @param itemId - Jellyfin item identifier.
     * @returns Promise resolving after rendering is scheduled.
     */
    public static async showItemId(itemId: string): Promise<void> {
        if (!hasVideoSupport() || !itemId) {
            return;
        }

        const { generation } = this.overlayGate.begin();

        try {
            const response = await getUserLibraryApi(
                JellyfinApi.jellyfinApi
            ).getItem({
                itemId
            });

            if (!this.overlayGate.isCurrent(generation)) {
                return;
            }

            await DocumentManager.showItem(response.data, generation);
        } catch {
            return;
        }
    }

    /**
     * Update community and critic rating indicators.
     * @param item - Jellyfin item.
     */
    private static setRating(item: BaseItemDto): void {
        const starRating = this.getElementById('star-rating');
        const starRatingValue = this.getElementById('star-rating-value');

        if (item.CommunityRating != null) {
            starRatingValue.textContent = item.CommunityRating.toFixed(1);
            this.setVisibility(starRating, true);
            this.setVisibility(starRatingValue, true);
        } else {
            this.setVisibility(starRating, false);
            this.setVisibility(starRatingValue, false);
        }

        const criticRating = this.getElementById('critic-rating');
        const criticRatingValue = this.getElementById('critic-rating-value');
        const verdict = resolveCriticVerdict(item.CriticRating);

        if (verdict && item.CriticRating != null) {
            criticRating.classList.add(verdict);
            criticRating.classList.remove(
                verdict === 'fresh' ? 'rotten' : 'fresh'
            );
            criticRatingValue.textContent = item.CriticRating.toString();
            this.setVisibility(criticRating, true);
            this.setVisibility(criticRatingValue, true);
        } else {
            this.setVisibility(criticRating, false);
            this.setVisibility(criticRatingValue, false);
        }
    }

    /**
     * Resolve and preload the backdrop image for an item.
     * @param item - Item to resolve backdrop for, or null.
     * @returns Preloaded backdrop URL or null.
     */
    public static getWaitingBackdropUrl(
        item: BaseItemDto | null
    ): Promise<string | null> {
        return this.preloadImage(
            resolveBackdropImageUrl(item, createJellyfinImageUrl)
        );
    }

    /**
     * Apply the waiting backdrop image and description label.
     * @param src - Backdrop image URL or null.
     * @param item - Item associated with the backdrop, or null.
     */
    public static setWaitingBackdrop(
        src: string | null,
        item: BaseItemDto | null
    ): void {
        const backdropElement = this.querySelector(
            '#waiting-container-backdrop'
        );

        this.setBackgroundImage(backdropElement, src);

        const descriptionElement = this.getElementById('waiting-description');

        descriptionElement.textContent = item?.Name ?? '';
    }

    /**
     * Fetch and display a random PG-13 or lower backdrop on the waiting screen.
     * @param generation - Optional active overlay generation token.
     * @returns Promise resolving after backdrop scheduling completes.
     */
    private static async setRandomUserBackdrop(
        generation?: number
    ): Promise<void> {
        const activeGeneration =
            generation ?? this.overlayGate.begin().generation;

        try {
            const response = await getItemsApi(
                JellyfinApi.jellyfinApi
            ).getItems({
                imageTypes: ['Backdrop'],
                includeItemTypes: ['Movie', 'Series'],
                limit: 1,
                maxOfficialRating: 'PG-13',
                recursive: true,
                sortBy: ['Random']
            });

            if (!this.overlayGate.isCurrent(activeGeneration)) {
                return;
            }

            const result = response.data;
            let src: string | null = null;
            let item: BaseItemDto | null = null;

            if (result.Items?.[0]) {
                item = result.Items[0];
                src = await DocumentManager.getWaitingBackdropUrl(item);
            }

            if (!this.overlayGate.isCurrent(activeGeneration)) {
                return;
            }

            requestAnimationFrame(() => {
                if (!this.overlayGate.isCurrent(activeGeneration)) {
                    return;
                }

                DocumentManager.setWaitingBackdrop(src, item);
            });
        } catch {
            return;
        }
    }

    /**
     * Stop the backdrop rotation timer without invalidating an active overlay generation.
     */
    private static clearBackdropTimerOnly(): void {
        if (this.backdropTimer !== null) {
            clearInterval(this.backdropTimer);
            this.backdropTimer = null;
        }
    }

    /**
     * Stop the backdrop rotation and cancel pending overlay work.
     */
    public static clearBackdropInterval(): void {
        this.clearBackdropTimerOnly();
        this.overlayGate.cancel();
    }

    /**
     * Start rotating random library backdrops while idle.
     * @returns Promise resolving after the first backdrop fetch settles.
     */
    public static async startBackdropInterval(): Promise<void> {
        if (!hasVideoSupport()) {
            return;
        }

        this.clearBackdropTimerOnly();

        const { generation } = this.overlayGate.begin();

        this.backdropTimer = window.setInterval(
            () => void DocumentManager.setRandomUserBackdrop(),
            this.backdropPeriodMs
        );

        await this.setRandomUserBackdrop(generation);
    }

    /**
     * Set the CAF media player's loading backdrop custom property.
     * @param item - Jellyfin item being loaded.
     */
    public static setPlayerBackdrop(item: BaseItemDto): void {
        if (!hasVideoSupport()) {
            return;
        }

        const backdropUrl = resolveBackdropImageUrl(
            item,
            createJellyfinImageUrl
        );

        if (backdropUrl != null) {
            window.mediaElement?.style.setProperty(
                '--background-image',
                `url("${backdropUrl}")`
            );
        } else {
            window.mediaElement?.style.removeProperty('--background-image');
        }
    }

    /**
     * Set the item logo image.
     * @param src - Logo URL or null.
     */
    public static setLogo(src: string | null): void {
        this.setBackgroundImage(this.querySelector('.detailLogo'), src);
    }

    /**
     * Set the item detail poster image.
     * @param src - Poster URL or null.
     */
    public static setDetailImage(src: string | null): void {
        this.setBackgroundImage(this.querySelector('.detailImage'), src);
    }

    /**
     * Toggle the d-none visibility class on an element.
     * @param element - Target element.
     * @param visible - True to remove d-none, false to add d-none.
     */
    private static setVisibility(element: HTMLElement, visible: boolean): void {
        if (visible) {
            element.classList.remove('d-none');
        } else {
            element.classList.add('d-none');
        }
    }

    /**
     * Resolve an HTML element by ID or throw a ReferenceError.
     * @param id - Element ID.
     * @returns Matching HTML element.
     */
    private static getElementById(id: string): HTMLElement {
        const element = document.getElementById(id);

        if (!element) {
            throw new ReferenceError(`Cannot find element ${id} by id`);
        }

        return element;
    }

    /**
     * Resolve an HTML element by selector or throw a ReferenceError.
     * @param selector - CSS selector.
     * @returns Matching HTML element.
     */
    private static querySelector(selector: string): HTMLElement {
        const element = document.querySelector<HTMLElement>(selector);

        if (!element) {
            throw new ReferenceError(`Cannot find element ${selector}`);
        }

        return element;
    }
}
