import { broadcastToMessageBus } from '../helpers';
import { JellyfinApi } from '../components/jellyfinApi';
import { CommandHandler } from '../components/commandHandler';
import type { DataMessage, SubtitleAppearance } from '../types/global';

export const LEGACY_CONNECTSDK_NAMESPACE = 'urn:x-cast:com.connectsdk';

export interface LegacyMessagePayload extends DataMessage {
    readonly accessToken?: string | null;
    readonly maxBitrate?: number | null;
    readonly receiverName?: string | null;
    readonly serverAddress?: string | null;
    readonly subtitleAppearance?: SubtitleAppearance | null;
}

export interface LegacyAdapterCallbacks {
    readonly onServerAuthenticated: (serverKey: string) => void;
}

/**
 * Parse and validate an incoming legacy ConnectSDK message payload.
 * @param rawData - Raw message data (object on Android, JSON string on Chromium).
 * @param senderId - Sender identifier attached by CAF.
 * @returns Parsed message payload or null if invalid JSON.
 */
export function parseLegacyMessage(
    rawData: unknown,
    senderId?: string
): LegacyMessagePayload | null {
    let parsed: unknown = rawData;

    if (typeof parsed === 'string') {
        try {
            parsed = JSON.parse(parsed);
        } catch {
            return null;
        }
    }

    if (!parsed || typeof parsed !== 'object') {
        return null;
    }

    const record = parsed as Record<string, unknown>;
    const existingOptions =
        record.options && typeof record.options === 'object'
            ? (record.options as Record<string, unknown>)
            : {};

    return {
        ...(record as unknown as LegacyMessagePayload),
        options: {
            ...existingOptions,
            senderId
        } as unknown as DataMessage['options']
    };
}

/**
 * Dispatch a validated legacy ConnectSDK message into JellyfinApi and CommandHandler.
 * @param data - Parsed legacy message payload.
 * @param callbacks - Adapter callbacks for capability reporting.
 */
export function handleLegacyMessage(
    data: LegacyMessagePayload,
    callbacks: LegacyAdapterCallbacks
): void {
    if (!data.command || !data.serverAddress || !data.accessToken) {
        broadcastToMessageBus({
            message:
                'Missing one or more required params - command,options,userId,accessToken,serverAddress',
            type: 'error'
        });

        return;
    }

    JellyfinApi.setServerInfo(
        data.accessToken,
        data.serverAddress,
        data.receiverName
    );

    if (data.subtitleAppearance) {
        window.subtitleAppearance = data.subtitleAppearance;
    }

    if (data.maxBitrate) {
        window.MaxBitrate = data.maxBitrate;
    }

    callbacks.onServerAuthenticated(
        `${data.serverAddress}|${data.accessToken}`
    );
    CommandHandler.processMessage(data, data.command);
}

/**
 * Attach the legacy urn:x-cast:com.connectsdk custom namespace adapter to CastReceiverContext.
 * @param context - Active CAF CastReceiverContext.
 * @param callbacks - Adapter callbacks.
 * @returns Cleanup function removing the custom namespace listener.
 */
export function installLegacyConnectSdkAdapter(
    context: framework.CastReceiverContext,
    callbacks: LegacyAdapterCallbacks
): () => void {
    const listener = (messageEvent: framework.system.Message): void => {
        const parsed = parseLegacyMessage(
            messageEvent.data,
            messageEvent.senderId
        );

        window.senderId = messageEvent.senderId;

        if (!parsed) {
            broadcastToMessageBus({
                message: 'Invalid JSON message payload from sender',
                type: 'error'
            });

            return;
        }

        handleLegacyMessage(parsed, callbacks);
    };

    context.addCustomMessageListener(LEGACY_CONNECTSDK_NAMESPACE, listener);

    return (): void => {
        context.removeCustomMessageListener(
            LEGACY_CONNECTSDK_NAMESPACE,
            listener as unknown as (event: framework.system.Event) => void
        );
    };
}
