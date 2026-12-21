import type { PosterAspect } from '../../domain/formatting';
import type { RecoveryErrorKind } from '../../domain/recoveryErrors';
import type {
    OsdToastAccent,
    RebufferCapsuleViewModel,
    ReceiverViewModel
} from '../../domain/state';
import type { StatusChipAccent } from './types';

export const CUSTOM_ACCENT_PROPS: readonly string[] = Object.freeze([
    '--tn-accent',
    '--tn-accent-glow',
    '--tn-border',
    '--tn-border-strong',
    '--tn-frost',
    '--tn-frost-deep',
    '--tn-frost-hi',
    '--tn-frost-mid',
    '--tn-progress-end',
    '--tn-progress-start'
]);

export const DEVICE_CAPABILITY_CLASSES: readonly string[] = Object.freeze([
    'is-dpad',
    'is-lite',
    'is-touch'
]);

export const WAITING_BACKDROP_CLEAR_DELAY_MS = 1300;
export const DETAILS_BACKDROP_CLEAR_DELAY_MS = 550;
export const MUSIC_BACKDROP_CLEAR_DELAY_MS = 650;
export const MUSIC_COVER_CLEAR_DELAY_MS = 450;
export const PHOTO_LAYER_CLEAR_DELAY_MS = 950;

export const EMPTY_STRING_LIST: readonly string[] = Object.freeze([]);

export const ASPECT_CLASSES: readonly string[] = Object.freeze([
    'aspect-portrait',
    'aspect-square',
    'aspect-wide'
]);

export const ASPECT_CLASS_MAP: Readonly<Record<PosterAspect, string>> =
    Object.freeze({
        portrait: 'aspect-portrait',
        square: 'aspect-square',
        wide: 'aspect-wide'
    });

export const BODY_MODE_CLASSES: readonly ReceiverViewModel['mode'][] =
    Object.freeze([
        'audiobook',
        'boot',
        'details',
        'error',
        'loading',
        'music',
        'photo',
        'playback',
        'syncplay_lobby',
        'waiting'
    ]);

export const ERROR_ACCENT_CLASSES: readonly string[] = Object.freeze([
    'err-auth',
    'err-fatal',
    'err-network',
    'err-not-found'
]);

export const ERROR_KIND_CLASS_MAP: Readonly<Record<RecoveryErrorKind, string>> =
    Object.freeze({
        auth: 'err-auth',
        fatal: 'err-fatal',
        network: 'err-network',
        not_found: 'err-not-found'
    });

export const OSD_ACCENT_CLASSES: readonly string[] = Object.freeze([
    'osd-amber',
    'osd-frost',
    'osd-green',
    'osd-red',
    'osd-violet'
]);

export const OSD_ACCENT_CLASS_MAP: Readonly<Record<OsdToastAccent, string>> =
    Object.freeze({
        amber: 'osd-amber',
        frost: 'osd-frost',
        green: 'osd-green',
        red: 'osd-red',
        violet: 'osd-violet'
    });

export const REBUFFER_ACCENT_CLASSES: readonly string[] = Object.freeze([
    'capsule-amber',
    'capsule-frost',
    'capsule-violet'
]);

export const REBUFFER_ACCENT_CLASS_MAP: Readonly<
    Record<RebufferCapsuleViewModel['accent'], string>
> = Object.freeze({
    amber: 'capsule-amber',
    frost: 'capsule-frost',
    violet: 'capsule-violet'
});

export const STATUS_CHIP_CLASSES: readonly string[] = Object.freeze([
    'chip-amber',
    'chip-frost',
    'chip-green',
    'chip-red',
    'chip-violet'
]);

export const STATUS_CHIP_CLASS_MAP: Readonly<Record<StatusChipAccent, string>> =
    Object.freeze({
        amber: 'chip-amber',
        frost: 'chip-frost',
        green: 'chip-green',
        red: 'chip-red',
        violet: 'chip-violet'
    });
