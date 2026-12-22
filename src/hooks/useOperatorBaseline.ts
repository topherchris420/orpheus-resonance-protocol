import { useCallback, useEffect, useRef, useState } from 'react';
import { usePersistentState } from './usePersistentState';
import { AutoRecalibrationTracker } from '@/lib/autoRecalibration';

export interface OperatorBaseline {
  /** Resting stress level captured during calibration (0-1). */
  stress: number;
  /** Typical squad cohesion captured during calibration (0-1). */
  cohesion: number;
  /** Natural variability of each signal, used as the scaling window. */
  stressSpread: number;
  cohesionSpread: number;
  capturedAt: number;
  samples: number;
}

export const BASELINE_STORAGE_KEY = 'orpheus.calibration.baseline';
export const CALIBRATION_DURATION_MS = 20000;
const SAMPLE_INTERVAL_MS = 2500;
const MIN_SPREAD = 0.05;

export interface BaselineSignals {
  stress: number;
  cohesion: number;
}

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length);

const spreadOf = (values: number[]) => {
  if (values.length < 2) return MIN_SPREAD;
  const average = mean(values);
  const variance = mean(values.map((value) => (value - average) ** 2));
  return Math.max(MIN_SPREAD, Math.sqrt(variance) * 2);
};

/** Applies a reference window to simulated metric values. */
export const applyBaseline = (value: number, baseline: number, spread: number): number =>
  Math.min(1, Math.max(0, 0.5 + (value - baseline) / (2 * Math.max(MIN_SPREAD, spread))));

export interface UseOperatorBaselineResult {
  baseline: OperatorBaseline | null;
  isCalibrating: boolean;
  progress: number;
  startCalibration: () => void;
  cancelCalibration: () => void;
  clearBaseline: () => void;
  adjustBaseline: (patch: Partial<OperatorBaseline>) => void;
  autoEnabled: boolean;
  setAutoEnabled: (enabled: boolean) => void;
  automaticCapture: boolean;
}

/** Captures a local reference window for generated stress and cohesion values. */
export const useOperatorBaseline = (signals: BaselineSignals, conditionKey = 'session'): UseOperatorBaselineResult => {
  const [baseline, setBaseline] = usePersistentState<OperatorBaseline | null>(
    BASELINE_STORAGE_KEY,
    null,
    (value) =>
      value === null ||
      (typeof value === 'object' &&
        !Array.isArray(value) &&
        ['stress', 'cohesion', 'stressSpread', 'cohesionSpread', 'capturedAt', 'samples'].every(
          (key) => {
            const field = (value as Record<string, unknown>)[key];
            return typeof field === 'number' && Number.isFinite(field);
          },
        )),
  );
  const [isCalibrating, setIsCalibrating] = useState(false);
  const [progress, setProgress] = useState(0);
  // Session-only opt-in; a new session never silently changes the operator's reference.
  const [autoEnabled, setAutoEnabledState] = useState(false);
  const [automaticCapture, setAutomaticCapture] = useState(false);
  const conditionRef = useRef(conditionKey);
  conditionRef.current = conditionKey;
  const tracker = useRef<AutoRecalibrationTracker>();
  if (!tracker.current) tracker.current = new AutoRecalibrationTracker(conditionKey, Date.now());
  const captureKey = useRef(conditionKey);
  const statusRef = useRef({ autoEnabled, baseline, isCalibrating, automaticCapture });
  statusRef.current = { autoEnabled, baseline, isCalibrating, automaticCapture };

  const signalsRef = useRef(signals);
  signalsRef.current = signals;

  const stressSamples = useRef<number[]>([]);
  const cohesionSamples = useRef<number[]>([]);

  useEffect(() => {
    const interval = setInterval(() => {
      const now = Date.now();
      const key = conditionRef.current;
      tracker.current!.observe(key, now);
      const status = statusRef.current;
      if (status.automaticCapture && status.isCalibrating && key !== captureKey.current) {
        setIsCalibrating(false);
        setAutomaticCapture(false);
        setProgress(0);
        return;
      }
      if (tracker.current!.ready(now, status.autoEnabled, Boolean(status.baseline), status.isCalibrating)) {
        captureKey.current = key;
        setProgress(0);
        setAutomaticCapture(true);
        setIsCalibrating(true);
      }
    }, SAMPLE_INTERVAL_MS);
    return () => clearInterval(interval);
  }, []);

  useEffect(() => {
    if (!isCalibrating) return;

    stressSamples.current = [];
    cohesionSamples.current = [];
    const startedAt = Date.now();

    const interval = setInterval(() => {
      // Never combine samples from two automatic session-condition windows.
      if (statusRef.current.automaticCapture && conditionRef.current !== captureKey.current) return;
      stressSamples.current.push(signalsRef.current.stress);
      cohesionSamples.current.push(signalsRef.current.cohesion);

      const elapsed = Date.now() - startedAt;
      setProgress(Math.min(1, elapsed / CALIBRATION_DURATION_MS));

      if (elapsed >= CALIBRATION_DURATION_MS) {
        setBaseline({
          stress: mean(stressSamples.current),
          cohesion: mean(cohesionSamples.current),
          stressSpread: spreadOf(stressSamples.current),
          cohesionSpread: spreadOf(cohesionSamples.current),
          capturedAt: Date.now(),
          samples: stressSamples.current.length,
        });
        setIsCalibrating(false);
        setAutomaticCapture(false);
        tracker.current!.acknowledge(conditionRef.current, Date.now());
        setProgress(1);
      }
    }, SAMPLE_INTERVAL_MS);

    return () => clearInterval(interval);
  }, [isCalibrating, setBaseline]);

  const startCalibration = useCallback(() => {
    setAutomaticCapture(false);
    setProgress(0);
    setIsCalibrating(true);
  }, []);

  const cancelCalibration = useCallback(() => {
    tracker.current!.acknowledge(conditionRef.current, Date.now());
    setAutomaticCapture(false);
    setIsCalibrating(false);
    setProgress(0);
  }, []);

  const clearBaseline = useCallback(() => {
    setIsCalibrating(false);
    setAutomaticCapture(false);
    tracker.current!.acknowledge(conditionRef.current, Date.now());
    setBaseline(null);
    setProgress(0);
  }, [setBaseline]);

  const adjustBaseline = useCallback(
    (patch: Partial<OperatorBaseline>) => {
      tracker.current!.acknowledge(conditionRef.current, Date.now());
      setBaseline((previous) => {
        const base: OperatorBaseline = previous ?? {
          stress: 0.5,
          cohesion: 0.5,
          stressSpread: 0.2,
          cohesionSpread: 0.2,
          capturedAt: Date.now(),
          samples: 0,
        };
        return { ...base, ...patch, capturedAt: Date.now() };
      });
    },
    [setBaseline],
  );

  const setAutoEnabled = useCallback((enabled: boolean) => {
    tracker.current!.resetCondition(conditionRef.current, Date.now());
    setAutoEnabledState(enabled);
    if (!enabled && statusRef.current.automaticCapture) {
      setIsCalibrating(false);
      setAutomaticCapture(false);
      setProgress(0);
    }
  }, []);

  return {
    baseline,
    isCalibrating,
    progress,
    startCalibration,
    cancelCalibration,
    clearBaseline,
    adjustBaseline,
    autoEnabled,
    setAutoEnabled,
    automaticCapture,
  };
};
