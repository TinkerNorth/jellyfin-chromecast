import type { BaseItemDto } from '@jellyfin/sdk/lib/generated-client';
import { getItemsApi, getUserLibraryApi } from '@jellyfin/sdk/lib/utils/api';
import { GenerationGate } from '../playback/generationGate';
import { AppStatus } from '../types/appStatus';
import {
    deriveViewState,
    type OverlayIntent,
    type ReceiverViewState
} from '../ui/viewState';
import { parseISO8601Date, TicksPerSecond, ticksToSeconds } from '../helpers';
import { JellyfinApi } from './jellyfinApi';
import { hasVideoSupport } from './codecSupportHelper';

const MISC_INFO_SEPARATOR = '\u00A0\u00A0\u00A0\u00A0';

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
        if (src) {
            element.style.backgroundImage = `url("${src}")`;
        } else {
            element.style.backgroundImage = '';
        }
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
     * Resolve and preload the primary poster image for an item.
     * @param item - Jellyfin item.
     * @returns Preloaded URL or null.
     */
    private static getPrimaryImageUrl(
        item: BaseItemDto
    ): Promise<string | null> {
        let src: string | null = null;

        if (item.AlbumPrimaryImageTag && item.AlbumId) {
            src = JellyfinApi.createImageUrl(
                item.AlbumId,
                'Primary',
                item.AlbumPrimaryImageTag
            );
        } else if (item.ImageTags?.Primary && item.Id) {
            src = JellyfinApi.createImageUrl(
                item.Id,
                'Primary',
                item.ImageTags.Primary
            );
        }

        if (
            item.UserData?.PlayedPercentage &&
            item.UserData.PlayedPercentage < 100 &&
            !item.IsFolder &&
            src != null
        ) {
            src += `&PercentPlayed=${item.UserData.PlayedPercentage}`;
        }

        return this.preloadImage(src);
    }

    /**
     * Resolve and preload the logo image for an item.
     * @param item - Jellyfin item.
     * @returns Preloaded URL or null.
     */
    private static getLogoUrl(item: BaseItemDto): Promise<string | null> {
        let src: string | null = null;

        if (item.ImageTags?.Logo && item.Id) {
            src = JellyfinApi.createImageUrl(
                item.Id,
                'Logo',
                item.ImageTags.Logo
            );
        } else if (item.ParentLogoItemId && item.ParentLogoImageTag) {
            src = JellyfinApi.createImageUrl(
                item.ParentLogoItemId,
                'Logo',
                item.ParentLogoImageTag
            );
        }

        return this.preloadImage(src);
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
            this.getPrimaryImageUrl(item),
            this.getLogoUrl(item)
        ]);

        if (!this.overlayGate.isCurrent(generation)) {
            return;
        }

        requestAnimationFrame(() => {
            if (!this.overlayGate.isCurrent(generation)) {
                return;
            }

            this.setWaitingBackdrop(urls[0], item);
            this.setDetailImage(urls[1]);
            this.setLogo(urls[2]);

            this.setOverview(item.Overview ?? null);
            this.setGenres(item.Genres?.join(' / ') ?? null);
            this.setDisplayName(item);
            this.setMiscInfo(item);
            this.setRating(item);

            if (item.UserData?.Played) {
                this.setPlayedIndicator(true);
            } else if (item.UserData?.UnplayedItemCount) {
                this.setPlayedIndicator(item.UserData.UnplayedItemCount);
            } else {
                this.setPlayedIndicator(false);
            }

            const playedPercentage = item.UserData?.PlayedPercentage ?? 0;

            if (
                playedPercentage > 0 &&
                playedPercentage < 100 &&
                !item.IsFolder
            ) {
                this.setHasPlayedPercentage(true);
                this.setPlayedPercentage(playedPercentage);
            } else {
                this.setHasPlayedPercentage(false);
                this.setPlayedPercentage(0);
            }

            const playerState =
                window.playerManager?.getPlayerState() ??
                cast.framework.messages.PlayerState.IDLE;

            this.setOverlayIntent('details', playerState, false);
        });
    }

    /**
     * Set value of played indicator.
     * @param value - True if played, false to hide, or number of unplayed items.
     */
    private static setPlayedIndicator(value: boolean | number): void {
        const playedIndicatorOk = this.getElementById('played-indicator-ok');
        const playedIndicatorValue = this.getElementById(
            'played-indicator-value'
        );

        if (value === true) {
            this.setVisibility(playedIndicatorValue, false);
            this.setVisibility(playedIndicatorOk, true);
        } else if (value === false) {
            this.setVisibility(playedIndicatorValue, false);
            this.setVisibility(playedIndicatorOk, false);
        } else {
            playedIndicatorValue.textContent = value.toString();
            this.setVisibility(playedIndicatorValue, true);
            this.setVisibility(playedIndicatorOk, false);
        }
    }

    /**
     * Look up an item by ID and render its details page.
     * @param itemId - Jellyfin item identifier.
     * @returns Promise resolving after rendering is scheduled.
     */
    public static async showItemId(itemId: string): Promise<void> {
        if (!hasVideoSupport()) {
            return;
        }

        const { generation } = this.overlayGate.begin();

        const response = await getUserLibraryApi(
            JellyfinApi.jellyfinApi
        ).getItem({
            itemId
        });

        if (!this.overlayGate.isCurrent(generation)) {
            return;
        }

        await DocumentManager.showItem(response.data, generation);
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

        if (item.CriticRating != null) {
            const verdict = item.CriticRating >= 60 ? 'fresh' : 'rotten';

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
        let src: string | null = null;

        if (item != null) {
            if (item.BackdropImageTags?.length && item.Id) {
                src = JellyfinApi.createImageUrl(
                    item.Id,
                    'Backdrop',
                    item.BackdropImageTags[0]
                );
            } else if (
                item.ParentBackdropItemId &&
                item.ParentBackdropImageTags?.length
            ) {
                src = JellyfinApi.createImageUrl(
                    item.ParentBackdropItemId,
                    'Backdrop',
                    item.ParentBackdropImageTags[0]
                );
            }
        }

        return this.preloadImage(src);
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

        let backdropUrl: string | null = null;

        if (item.BackdropImageTags?.length && item.Id) {
            backdropUrl = JellyfinApi.createImageUrl(
                item.Id,
                'Backdrop',
                item.BackdropImageTags[0]
            );
        } else if (
            item.ParentBackdropItemId &&
            item.ParentBackdropImageTags?.length
        ) {
            backdropUrl = JellyfinApi.createImageUrl(
                item.ParentBackdropItemId,
                'Backdrop',
                item.ParentBackdropImageTags[0]
            );
        }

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
        const element = this.querySelector('.detailLogo');

        this.setBackgroundImage(element, src);
    }

    /**
     * Set the item detail poster image.
     * @param src - Poster URL or null.
     */
    public static setDetailImage(src: string | null): void {
        const element = this.querySelector('.detailImage');

        this.setBackgroundImage(element, src);
    }

    /**
     * Format and set the item display title.
     * @param item - Jellyfin item.
     */
    private static setDisplayName(item: BaseItemDto): void {
        const name = item.EpisodeTitle ?? item.Name ?? '';

        let displayName = name;

        if (item.Type === 'TvChannel') {
            if (item.Number) {
                displayName = `${item.Number} ${name}`;
            }
        } else if (
            item.Type === 'Episode' &&
            item.IndexNumber != null &&
            item.ParentIndexNumber != null
        ) {
            let episode = `S${item.ParentIndexNumber}, E${item.IndexNumber}`;

            if (item.IndexNumberEnd) {
                episode += `-${item.IndexNumberEnd}`;
            }

            displayName = `${episode} - ${name}`;
        }

        const element = this.querySelector('.displayName');

        element.textContent = displayName;
    }

    /**
     * Set the genres line text.
     * @param name - Genres string or null.
     */
    private static setGenres(name: string | null): void {
        const element = this.querySelector('.genres');

        element.textContent = name ?? '';
    }

    /**
     * Set the overview summary text.
     * @param name - Overview string or null.
     */
    private static setOverview(name: string | null): void {
        const element = this.querySelector('.overview');

        element.textContent = name ?? '';
    }

    /**
     * Set the details page progress bar value.
     * @param value - Completion percentage (0-100).
     */
    private static setPlayedPercentage(value = 0): void {
        const element = this.querySelector(
            '.itemProgressBar'
        ) as HTMLProgressElement;

        element.value = value;
    }

    /**
     * Toggle visibility of the details page progress bar.
     * @param value - True to display the progress bar.
     */
    private static setHasPlayedPercentage(value: boolean): void {
        const element = this.querySelector('.detailImageProgressContainer');

        this.setVisibility(element, value);
    }

    /**
     * Format a duration in Jellyfin ticks as h:mm:ss or m:ss.
     * @param ticks - Duration in Jellyfin ticks.
     * @returns Human-readable duration string.
     */
    private static formatRunningTime(ticks: number): string {
        const ticksPerMinute = TicksPerSecond * 60;
        const ticksPerHour = ticksPerMinute * 60;

        const parts: string[] = [];

        const hours = Math.floor(ticks / ticksPerHour);

        if (hours) {
            parts.push(hours.toString());
        }

        let remaining = ticks - hours * ticksPerHour;
        const minutes = Math.floor(remaining / ticksPerMinute);

        remaining -= minutes * ticksPerMinute;

        if (minutes < 10 && hours) {
            parts.push(`0${minutes.toString()}`);
        } else {
            parts.push(minutes.toString());
        }

        const seconds = Math.floor(ticksToSeconds(remaining));

        if (seconds < 10) {
            parts.push(`0${seconds.toString()}`);
        } else {
            parts.push(seconds.toString());
        }

        return parts.join(':');
    }

    /**
     * Render year, runtime, rating, and 3D metadata on the details page.
     * @param item - Jellyfin item.
     */
    private static setMiscInfo(item: BaseItemDto): void {
        const info: string[] = [];

        if (item.Type === 'Episode' && item.PremiereDate) {
            const parsed = parseISO8601Date(item.PremiereDate);

            if (!Number.isNaN(parsed.getTime())) {
                info.push(parsed.toLocaleDateString());
            }
        }

        if (item.StartDate) {
            const parsed = parseISO8601Date(item.StartDate);

            if (!Number.isNaN(parsed.getTime())) {
                info.push(parsed.toLocaleDateString());
            }
        }

        if (item.ProductionYear && item.Type === 'Series') {
            if (item.Status === 'Continuing') {
                info.push(`${item.ProductionYear}-Present`);
            } else {
                let text = item.ProductionYear.toString();

                if (item.EndDate) {
                    const parsedEnd = parseISO8601Date(item.EndDate);

                    if (
                        !Number.isNaN(parsedEnd.getTime()) &&
                        parsedEnd.getFullYear() !== item.ProductionYear
                    ) {
                        text += `-${parsedEnd.getFullYear()}`;
                    }
                }

                info.push(text);
            }
        }

        if (item.Type !== 'Series' && item.Type !== 'Episode') {
            if (item.ProductionYear) {
                info.push(item.ProductionYear.toString());
            } else if (item.PremiereDate) {
                const parsed = parseISO8601Date(item.PremiereDate);

                if (!Number.isNaN(parsed.getTime())) {
                    info.push(parsed.getFullYear().toString());
                }
            }
        }

        if (item.RunTimeTicks && item.Type !== 'Series') {
            if (item.Type === 'Audio') {
                info.push(this.formatRunningTime(item.RunTimeTicks));
            } else {
                const minutes = item.RunTimeTicks / 600000000 || 1;

                info.push(`${Math.round(minutes)}min`);
            }
        }

        if (
            item.OfficialRating &&
            item.Type !== 'Season' &&
            item.Type !== 'Episode'
        ) {
            info.push(item.OfficialRating);
        }

        if (item.Video3DFormat) {
            info.push('3D');
        }

        const element = this.getElementById('miscInfo');

        element.textContent = info.join(MISC_INFO_SEPARATOR);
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
