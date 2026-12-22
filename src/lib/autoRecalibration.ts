export const AUTO_SETTLE_MS = 10_000;
export const AUTO_COOLDOWN_MS = 60_000;

// Ignore routine intensity drift; react only to low / medium / high pressure bands.
export const sessionConditionKey = (phase: number, redTeamActive: boolean, intensity: number) =>
  `${phase}:${redTeamActive}:${redTeamActive ? Math.min(2, Math.floor(intensity * 3)) : 0}`;

/** Only explicit session-condition changes trigger sampling, never rising stress itself. */
export class AutoRecalibrationTracker {
  private accepted: string;
  private observed: string;
  private changedAt: number;
  private lastCaptureAt = -Infinity;

  constructor(key: string, now: number) {
    this.accepted = this.observed = key;
    this.changedAt = now;
  }

  observe(key: string, now: number) {
    if (key !== this.observed) {
      this.observed = key;
      this.changedAt = now;
    }
  }

  acknowledge(key: string, now: number) {
    this.observe(key, now);
    this.accepted = key;
    this.lastCaptureAt = now;
  }

  resetCondition(key: string, now: number) {
    this.observe(key, now);
    this.accepted = key;
  }

  ready(now: number, enabled: boolean, hasBaseline: boolean, capturing: boolean) {
    return enabled && hasBaseline && !capturing && this.observed !== this.accepted &&
      now - this.changedAt >= AUTO_SETTLE_MS && now - this.lastCaptureAt >= AUTO_COOLDOWN_MS;
  }
}