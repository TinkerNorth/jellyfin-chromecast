import {
    MAX_DEVICE_PROFILES,
    normalizeDeviceProfileKey
} from '../../domain/preferences';
import { ts } from '../../domain/settingsI18n';
import { BLOCKED_PROFILE_KEYS } from './helpers';
import type { SettingsContext } from './types';

/**
 * Controls per-device TV profile CRUD operations and active profile scope switching.
 */
export class DeviceProfilesController {
    private readonly ctx: SettingsContext;

    /**
     * Construct a DeviceProfilesController bound to the shared settings context.
     * @param ctx - Shared SettingsContext instance.
     */
    public constructor(ctx: SettingsContext) {
        this.ctx = ctx;
    }

    /**
     * Wire profile selector, add button, and delete button event listeners.
     */
    public bindEvents(): void {
        const { elements, listeners } = this.ctx;

        listeners.add(elements.profileSelect, 'change', () => {
            this.handleProfileSelectChange();
        });
        listeners.add(elements.profileAddButton, 'click', () => {
            this.addOrSelectDeviceProfile(elements.profileNameInput.value);
        });
        listeners.add(elements.profileDeleteButton, 'click', () => {
            this.handleProfileDeleteClick();
        });
    }

    /**
     * Rebuild the per-device profile selector options and localized editing scope caption.
     */
    public renderProfileSelector(): void {
        const { config, elements, state } = this.ctx;
        const globalOption = config.doc.createElement('option');

        globalOption.value = '';
        globalOption.setAttribute('data-i18n', 'profileGlobalDefault');
        globalOption.textContent = ts(
            'profileGlobalDefault',
            state.activeLocale
        );

        const sortedNames = Object.keys(state.deviceProfiles).sort((a, b) =>
            a < b ? -1 : 1
        );
        const profileOptions = sortedNames.map((name) => {
            const option = config.doc.createElement('option');

            option.value = name;
            option.textContent = name;

            return option;
        });

        elements.profileSelect.replaceChildren(globalOption, ...profileOptions);
        elements.profileSelect.value = state.selectedProfile;
        elements.profileScopeNote.textContent =
            state.selectedProfile.length > 0
                ? ts('profileScopeDeviceNote', state.activeLocale, {
                      device: state.selectedProfile
                  })
                : ts('profileScopeGlobalNote', state.activeLocale);
        this.ctx.syncInteractiveControls();
    }

    /**
     * Create a new per-device profile override or switch to an existing profile by normalized device name.
     * @param rawName - User-entered or Cast-reported device name.
     */
    public addOrSelectDeviceProfile(rawName: string): void {
        const { state } = this.ctx;

        if (state.busy) {
            return;
        }

        const normalizedKey = normalizeDeviceProfileKey(rawName);

        if (
            normalizedKey.length === 0 ||
            BLOCKED_PROFILE_KEYS.has(normalizedKey)
        ) {
            this.ctx.showStatus(
                'error',
                ts('errInvalidProfileName', state.activeLocale)
            );

            return;
        }

        const exists = Object.prototype.hasOwnProperty.call(
            state.deviceProfiles,
            normalizedKey
        );

        if (exists) {
            this.selectExistingProfile(normalizedKey);

            return;
        }

        this.createNewProfile(normalizedKey);
    }

    /**
     * Switch editing scope to an already-registered TV profile after committing current edits.
     * @param normalizedKey - Validated normalized device profile key.
     */
    private selectExistingProfile(normalizedKey: string): void {
        const { elements, state } = this.ctx;

        elements.profileNameInput.value = '';

        if (normalizedKey === state.selectedProfile) {
            this.ctx.showStatus(
                'info',
                ts('statusProfileAlreadyEditing', state.activeLocale, {
                    name: normalizedKey
                })
            );

            return;
        }

        if (!this.ctx.commitCurrentFormDraft()) {
            return;
        }

        state.selectedProfile = normalizedKey;
        this.renderProfileSelector();
        this.ctx.applyPreferencesToForm(this.ctx.getDisplayedPreferences());
        this.ctx.showStatus(
            'info',
            ts('statusProfileSwitched', state.activeLocale, {
                name: normalizedKey
            })
        );
    }

    /**
     * Create a new TV profile entry when under MAX_DEVICE_PROFILES and activate it.
     * @param normalizedKey - Validated normalized device profile key.
     */
    private createNewProfile(normalizedKey: string): void {
        const { elements, state } = this.ctx;

        if (Object.keys(state.deviceProfiles).length >= MAX_DEVICE_PROFILES) {
            this.ctx.showStatus(
                'error',
                ts('errProfileLimitReached', state.activeLocale, {
                    max: MAX_DEVICE_PROFILES
                })
            );

            return;
        }

        if (!this.ctx.commitCurrentFormDraft()) {
            return;
        }

        state.deviceProfiles[normalizedKey] = Object.freeze({});
        state.selectedProfile = normalizedKey;
        elements.profileNameInput.value = '';
        this.renderProfileSelector();
        this.ctx.applyPreferencesToForm(this.ctx.getDisplayedPreferences());
        this.ctx.showStatus(
            'info',
            ts('statusProfileCreated', state.activeLocale, {
                name: normalizedKey
            })
        );
    }

    /**
     * Switch active editing scope when the profile dropdown changes.
     */
    private handleProfileSelectChange(): void {
        const { elements, state } = this.ctx;

        if (state.busy) {
            elements.profileSelect.value = state.selectedProfile;

            return;
        }

        const targetProfile = elements.profileSelect.value;

        if (!this.ctx.commitCurrentFormDraft()) {
            elements.profileSelect.value = state.selectedProfile;

            return;
        }

        state.selectedProfile = targetProfile;
        this.renderProfileSelector();
        this.ctx.applyPreferencesToForm(this.ctx.getDisplayedPreferences());
    }

    /**
     * Delete the currently selected per-device profile and return to Global Defaults.
     */
    private handleProfileDeleteClick(): void {
        const { state } = this.ctx;

        if (state.busy || state.selectedProfile.length === 0) {
            return;
        }

        const removedName = state.selectedProfile;

        Reflect.deleteProperty(state.deviceProfiles, removedName);
        state.selectedProfile = '';
        this.renderProfileSelector();
        this.ctx.applyPreferencesToForm(state.globalPrefs);
        this.ctx.showStatus(
            'info',
            ts('statusProfileRemoved', state.activeLocale, {
                name: removedName
            })
        );
    }
}
