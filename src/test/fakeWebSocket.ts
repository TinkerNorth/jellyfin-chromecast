import type {
    WebSocketEventListener,
    WebSocketEventType,
    WebSocketLike
} from '../jellyfin/websocket';

/**
 * Deterministic in-memory WebSocketLike fake for unit and integration tests.
 */
export class FakeWebSocket implements WebSocketLike {
    public closeCalls = 0;
    public closed = false;
    public readyState = 0;
    public readonly sent: string[] = [];
    public throwOnClose = false;
    public throwOnSend = false;
    public readonly url: string;
    private readonly listeners = new Map<
        WebSocketEventType,
        Set<WebSocketEventListener>
    >();

    /**
     * Construct a FakeWebSocket capturing the requested connection URL.
     * @param url - WebSocket URL passed to the factory.
     */
    public constructor(url: string) {
        this.url = url;
    }

    /**
     * Register an event listener for the given WebSocket event type.
     * @param type - Event type.
     * @param listener - Callback to register.
     */
    public addEventListener(
        type: WebSocketEventType,
        listener: WebSocketEventListener
    ): void {
        let set = this.listeners.get(type);

        if (set === undefined) {
            set = new Set();
            this.listeners.set(type, set);
        }

        set.add(listener);
    }

    /**
     * Unregister an event listener for the given WebSocket event type.
     * @param type - Event type.
     * @param listener - Callback to remove.
     */
    public removeEventListener(
        type: WebSocketEventType,
        listener: WebSocketEventListener
    ): void {
        this.listeners.get(type)?.delete(listener);
    }

    /**
     * Record a sent frame or throw when configured to simulate send failure.
     * @param data - Outgoing WebSocket text frame.
     */
    public send(data: string): void {
        if (this.throwOnSend) {
            throw new Error('Socket send failed');
        }

        this.sent.push(data);
    }

    /**
     * Transition to CLOSED state or throw when configured to simulate close failure.
     */
    public close(): void {
        this.closeCalls += 1;
        this.closed = true;
        this.readyState = 3;

        if (this.throwOnClose) {
            throw new Error('Socket close failed');
        }
    }

    /**
     * Transition to OPEN and dispatch the open event.
     */
    public emitOpen(): void {
        this.readyState = 1;
        this.dispatch('open', {});
    }

    /**
     * Dispatch a message event carrying the provided payload string.
     * @param data - Raw message string.
     */
    public emitMessage(data: string): void {
        this.dispatch('message', { data });
    }

    /**
     * Serialize an object payload as JSON and dispatch it as a WebSocket message event.
     * @param payload - Serializable Jellyfin WebSocket frame.
     */
    public emitJsonMessage(payload: unknown): void {
        this.dispatch('message', { data: JSON.stringify(payload) });
    }

    /**
     * Dispatch an arbitrary raw event payload to message listeners.
     * @param event - Arbitrary event value.
     */
    public emitRawMessage(event: unknown): void {
        this.dispatch('message', event);
    }

    /**
     * Dispatch an error event.
     */
    public emitError(): void {
        this.dispatch('error', {});
    }

    /**
     * Transition to CLOSED and dispatch a close event.
     */
    public emitClose(): void {
        this.readyState = 3;
        this.dispatch('close', {});
    }

    /**
     * Count all currently attached event listeners across every event type.
     * @returns Total attached listener count.
     */
    public totalListeners(): number {
        let count = 0;

        for (const set of this.listeners.values()) {
            count += set.size;
        }

        return count;
    }

    /**
     * Invoke registered listeners for an event type.
     * @param type - Event type to dispatch.
     * @param event - Event payload.
     */
    private dispatch(type: WebSocketEventType, event: unknown): void {
        const set = this.listeners.get(type);

        if (set === undefined) {
            return;
        }

        for (const listener of [...set]) {
            listener(event);
        }
    }
}
