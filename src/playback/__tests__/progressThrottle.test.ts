import { describe, expect, test } from 'vitest';
import {
    createProgressThrottleState,
    evaluateProgressThrottle
} from '../progressThrottle';

describe('evaluateProgressThrottle', () => {
    test('throttles sender updates every 1500ms and server reports every 5000ms without flooding', () => {
        let state = createProgressThrottleState(0);
        const senderTimes: number[] = [];
        const serverTimes: number[] = [];

        for (let now = 250; now <= 6000; now += 250) {
            const previous = state;
            const decision = evaluateProgressThrottle(state, now);

            expect(Object.isFrozen(decision)).toBe(true);
            expect(Object.isFrozen(decision.nextState)).toBe(true);

            if (decision.reportToSender) {
                senderTimes.push(now);
            }

            if (decision.reportToServer) {
                serverTimes.push(now);
            }

            state = decision.nextState;

            if (decision.reportToSender) {
                expect(previous.lastSenderReportMs).not.toBe(now);
            }
        }

        expect(senderTimes).toStrictEqual([1500, 3000, 4500, 5000]);
        expect(serverTimes).toStrictEqual([5000]);
    });
});
