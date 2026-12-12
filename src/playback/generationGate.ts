export interface GenerationToken {
    readonly generation: number;
    readonly signal: AbortSignal;
}

/**
 * Coordinates single-flight async workflows by aborting superseded operations.
 */
export class GenerationGate {
    private controller: AbortController | null = null;
    private generation = 0;

    /**
     * Cancel any in-flight operation and start a new generation.
     * @returns Immutable token carrying the generation number and abort signal.
     */
    begin(): GenerationToken {
        this.controller?.abort();
        this.generation += 1;
        this.controller = new AbortController();

        return Object.freeze({
            generation: this.generation,
            signal: this.controller.signal
        });
    }

    /**
     * Cancel the active operation without starting a replacement.
     */
    cancel(): void {
        this.controller?.abort();
        this.controller = null;
        this.generation += 1;
    }

    /**
     * Check whether a previously issued generation token is still active.
     * @param generation - Generation number to verify.
     * @returns True if no newer begin() or cancel() has occurred.
     */
    isCurrent(generation: number): boolean {
        return generation === this.generation;
    }

    /**
     * Return the current generation counter.
     * @returns Current generation number.
     */
    currentGeneration(): number {
        return this.generation;
    }
}
