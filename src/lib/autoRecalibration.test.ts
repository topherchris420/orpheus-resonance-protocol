import { describe, expect, it } from 'vitest';
import { AutoRecalibrationTracker, sessionConditionKey } from './autoRecalibration';

describe('automatic baseline recalibration', () => {
  it('ignores small intensity drift but detects phase, mode, and pressure-band changes', () => {
    expect(sessionConditionKey(2, true, 0.1)).toBe(sessionConditionKey(2, true, 0.2));
    expect(sessionConditionKey(2, true, 0.2)).not.toBe(sessionConditionKey(2, true, 0.5));
    expect(sessionConditionKey(2, true, 0.2)).not.toBe(sessionConditionKey(3, true, 0.2));
    expect(sessionConditionKey(2, true, 0.2)).not.toBe(sessionConditionKey(2, false, 0.2));
    expect(sessionConditionKey(2, false, 0.2)).toBe(sessionConditionKey(2, false, 0));
  });
  it('requires a changed session condition stable for ten seconds', () => {
    const tracker = new AutoRecalibrationTracker('phase1', 0);
    expect(tracker.ready(100_000, true, true, false)).toBe(false);
    tracker.observe('phase2', 100_000);
    expect(tracker.ready(109_999, true, true, false)).toBe(false);
    expect(tracker.ready(110_000, true, true, false)).toBe(true);
  });
  it('does not trigger without opt-in, an initial baseline, or during sampling', () => {
    const tracker = new AutoRecalibrationTracker('phase1', 0);
    tracker.observe('redteam', 0);
    expect(tracker.ready(10_000, false, true, false)).toBe(false);
    expect(tracker.ready(10_000, true, false, false)).toBe(false);
    expect(tracker.ready(10_000, true, true, true)).toBe(false);
  });
  it('restarts settling on each change and ignores a return to the original condition', () => {
    const tracker = new AutoRecalibrationTracker('phase1', 0);
    tracker.observe('phase2', 0);
    tracker.observe('redteam', 9_000);
    expect(tracker.ready(10_000, true, true, false)).toBe(false);
    expect(tracker.ready(19_000, true, true, false)).toBe(true);
    tracker.observe('phase1', 20_000);
    expect(tracker.ready(30_000, true, true, false)).toBe(false);
  });
  it('keeps a sixty-second cooldown after completion, cancellation, or manual adjustment', () => {
    const tracker = new AutoRecalibrationTracker('phase1', 0);
    tracker.acknowledge('phase1', 20_000);
    tracker.observe('phase2', 21_000);
    expect(tracker.ready(79_999, true, true, false)).toBe(false);
    expect(tracker.ready(80_000, true, true, false)).toBe(true);
    tracker.acknowledge('phase2', 80_000);
    expect(tracker.ready(200_000, true, true, false)).toBe(false);
  });
});