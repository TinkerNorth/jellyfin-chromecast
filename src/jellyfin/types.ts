export type * from '../domain/jellyfinTypes';
export type { JellyfinPlaystateCommand as PlaystateCommand } from '../domain/jellyfinTypes';

export interface QuickConnectResult {
    readonly AppName?: string;
    readonly AppVersion?: string;
    readonly Authenticated?: boolean;
    readonly Code?: string;
    readonly DateAdded?: string;
    readonly DeviceId?: string;
    readonly DeviceName?: string;
    readonly Secret?: string;
}

export interface JellyfinWebSocketMessage {
    readonly Data?: unknown;
    readonly MessageId?: string | null;
    readonly MessageType?: string;
    readonly ServerId?: string | null;
}
