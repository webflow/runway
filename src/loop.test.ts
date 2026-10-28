import { describe, expect, it } from 'vitest';
import {
	LOOPS as FEWEST,
	RUNWAY_PX,
	lapsFor,
	nearestCopyDelta,
	recenterDelta,
	slackFor,
	wrap
} from './loop';

/** An arbitrary period: the real lap's length does not matter here. */
const P = 11376;
const LOOPS = 4;

describe('wrap', () => {
	it('is the identity inside the period', () => {
		expect(wrap(0, P)).toBe(0);
		expect(wrap(123.5, P)).toBe(123.5);
		expect(wrap(P - 1, P)).toBe(P - 1);
	});

	it('folds whole periods away', () => {
		expect(wrap(P, P)).toBe(0);
		expect(wrap(2 * P + 40, P)).toBe(40);
	});

	it('folds negatives upward', () => {
		expect(wrap(-1, P)).toBe(P - 1);
		expect(wrap(-P - 5, P)).toBe(P - 5);
	});

	it('is 0 for a degenerate period or input', () => {
		expect(wrap(100, 0)).toBe(0);
		expect(wrap(NaN, P)).toBe(0);
	});
});

describe('lapsFor', () => {
	it('makes the runway at least RUNWAY_PX long, in an even number of laps', () => {
		for (const period of [1, 799.5, 4000, 6400, P, 123457]) {
			const laps = lapsFor(period);
			expect(laps % 2).toBe(0);
			expect(laps * period).toBeGreaterThanOrEqual(RUNWAY_PX);
			// No more than two laps over.
			expect((laps - 2) * period).toBeLessThan(RUNWAY_PX);
		}
	});

	it('never gives fewer than four, however long the lap', () => {
		expect(lapsFor(RUNWAY_PX)).toBe(FEWEST);
		expect(lapsFor(10 * RUNWAY_PX)).toBe(FEWEST);
	});

	it('is four for a degenerate period', () => {
		expect(lapsFor(0)).toBe(FEWEST);
		expect(lapsFor(-1)).toBe(FEWEST);
		expect(lapsFor(NaN)).toBe(FEWEST);
		expect(lapsFor(Infinity)).toBe(FEWEST);
	});
});

describe('slackFor', () => {
	it('is half a lap on a runway of four, as it always was', () => {
		expect(slackFor(P, 4)).toBe(P / 2);
	});

	it('is a quarter of a long runway, less half a lap', () => {
		expect(slackFor(4000, 250)).toBe(250 * 1000 - 2000);
	});
});

describe('recenterDelta', () => {
	it('waits out a slack, then puts the offset within half a period of the middle', () => {
		const laps = 250;
		const mid = (laps / 2) * P;
		const slack = slackFor(P, laps);
		expect(recenterDelta(mid + slack, P, laps, slack)).toBe(0);
		expect(recenterDelta(mid - slack, P, laps, slack)).toBe(0);
		const far = mid + slack + 0.3 * P;
		expect(Math.abs(far + recenterDelta(far, P, laps, slack) - mid)).toBeLessThanOrEqual(P / 2);
		// Never less than half a period, whatever it is given.
		expect(recenterDelta(mid + 0.4 * P, P, laps, 0)).toBe(0);
	});

	/** The runway's middle: with four copies, the seam between the second and third. */
	const MID = Math.floor(LOOPS / 2) * P;

	it('is centered on a seam at the exact middle of the runway', () => {
		expect(LOOPS % 2).toBe(0);
		expect(MID).toBe((LOOPS * P) / 2);
		expect(recenterDelta(MID, P, LOOPS)).toBe(0);
	});

	it('has half a period of hysteresis each way', () => {
		expect(recenterDelta(MID + 0.49 * P, P, LOOPS)).toBe(0);
		expect(recenterDelta(MID - 0.49 * P, P, LOOPS)).toBe(0);
		expect(recenterDelta(MID + 0.51 * P, P, LOOPS)).toBe(-P);
		expect(recenterDelta(MID - 0.51 * P, P, LOOPS)).toBe(P);
	});

	it('never corrects for merely crossing the seam', () => {
		// The seam is wrap 0, where cold loads land and visits rest. A band
		// centered anywhere else puts it on an edge, and a drag back and forth
		// across the start folds on every crossing.
		for (const off of [1, 100, 0.3 * P]) {
			expect(recenterDelta(MID - off, P, LOOPS)).toBe(0);
			expect(recenterDelta(MID + off, P, LOOPS)).toBe(0);
		}
	});

	it('lands a cold load (offset 0) in the middle of the runway', () => {
		expect(recenterDelta(0, P, LOOPS)).toBe(MID);
	});

	it('folds more than one period away at once', () => {
		expect(recenterDelta(MID + 1.6 * P, P, LOOPS)).toBe(-2 * P);
	});

	it('never changes the wrapped coordinate', () => {
		for (const raw of [0, 0.2 * P, 0.7 * P, 1.3 * P, 1.9 * P, 2.4 * P, 2.95 * P, 3.6 * P]) {
			const delta = recenterDelta(raw, P, LOOPS);
			expect(wrap(raw + delta, P)).toBeCloseTo(wrap(raw, P), 6);
			// And it always ends up within half a period of the middle.
			expect(Math.abs(raw + delta - MID)).toBeLessThanOrEqual(P / 2 + 1e-6);
		}
	});

	it('is 0 for a degenerate period', () => {
		expect(recenterDelta(500, 0, LOOPS)).toBe(0);
	});
});

describe('nearestCopyDelta', () => {
	it('takes the short way round in both directions', () => {
		expect(nearestCopyDelta(100, 1500, 1580)).toBe(-180);
		expect(nearestCopyDelta(1500, 100, 1580)).toBe(180);
	});

	it('is a plain difference when that is shorter', () => {
		expect(nearestCopyDelta(100, 400, 1580)).toBe(300);
		expect(nearestCopyDelta(400, 100, 1580)).toBe(-300);
	});

	it('is 0 to itself', () => {
		expect(nearestCopyDelta(640, 640, 1580)).toBe(0);
	});
});
