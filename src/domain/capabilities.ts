import type { VideoRangeType } from './jellyfinTypes';

export type VideoCodec = 'av1' | 'h264' | 'hevc' | 'vp8' | 'vp9';

export type MaxResolutionCap = '1080p' | '4k' | 'auto';

export type CanDisplayTypeFn = (
    mimeType: string,
    codecs?: string,
    width?: number,
    height?: number,
    framerate?: number
) => boolean;

export interface RawDeviceCapabilities {
    readonly castLiteOnly?: boolean;
    readonly displaySupported: boolean;
    readonly dolbyAtmosSupported?: boolean;
    readonly dpadInputSupported?: boolean;
    readonly dvSupported?: boolean;
    readonly hdrSupported: boolean;
    readonly hiResAudioSupported?: boolean;
    readonly isGroup?: boolean;
    readonly sleepTimerOverlaySupported?: boolean;
    readonly touchInputSupported?: boolean;
}

export interface Resolution {
    readonly height: number;
    readonly width: number;
}

export interface ProbedVideoProfile {
    readonly maxBitDepth: number;
    readonly maxLevel: number;
    readonly maxResolution: Resolution;
    readonly minBitDepth: number;
    readonly profile: string;
    readonly ranges: readonly VideoRangeType[];
}

export interface ProbedVideoCodec {
    readonly codec: VideoCodec;
    readonly profiles: readonly ProbedVideoProfile[];
}

export interface DeviceCapabilitiesSnapshot {
    readonly ac3Supported: boolean;
    readonly audioCodecs: readonly string[];
    readonly castLiteOnly: boolean;
    readonly displaySupported: boolean;
    readonly dpadInputSupported: boolean;
    readonly dtsSupported: boolean;
    readonly dvSupported: boolean;
    readonly eac3Supported: boolean;
    readonly hdrSupported: boolean;
    readonly hiResAudioSupported: boolean;
    readonly hlsFmp4AudioCodecs: readonly string[];
    readonly hlsFmp4VideoCodecs: readonly VideoCodec[];
    readonly hlsTsAudioCodecs: readonly string[];
    readonly hlsTsVideoCodecs: readonly VideoCodec[];
    readonly isGroup: boolean;
    readonly maxDefaultBitrate: number;
    readonly maxFramerate: number;
    readonly mp4AudioCodecs: readonly string[];
    readonly mp4VideoCodecs: readonly VideoCodec[];
    readonly sleepTimerOverlaySupported: boolean;
    readonly surroundSupported: boolean;
    readonly touchInputSupported: boolean;
    readonly videoCodecs: readonly ProbedVideoCodec[];
    readonly webmAudioCodecs: readonly string[];
    readonly webmVideoCodecs: readonly VideoCodec[];
}

export interface CastDeviceUiCapabilities {
    readonly castLiteOnly: boolean;
    readonly dpadInputSupported: boolean;
    readonly touchInputSupported: boolean;
}
