/**
 * Synced measurement units preference (`metric` | `imperial`, default `metric`).
 * Kept i18n-free (like `localDate.ts`) so pure formatting modules (`geoTrack.ts`)
 * and Node tests can read the active unit preference without loading i18n or DOM.
 */
import { useSyncExternalStore } from 'react';

const MEASUREMENT_UNITS = ['metric', 'imperial'] as const;
export type MeasurementUnits = (typeof MEASUREMENT_UNITS)[number];

export function isMeasurementUnits(v: unknown): v is MeasurementUnits {
  return typeof v === 'string' && (MEASUREMENT_UNITS as readonly string[]).includes(v);
}

let currentUnits: MeasurementUnits = 'metric';
const listeners = new Set<() => void>();

export function setMeasurementUnits(units: MeasurementUnits): void {
  if (currentUnits === units) return;
  currentUnits = units;
  for (const cb of listeners) cb();
}

export function measurementUnitsSetting(): MeasurementUnits {
  return currentUnits;
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

/** Reactive measurement unit setting for maps, tracks, and telemetry charts. */
export function useMeasurementUnits(): MeasurementUnits {
  return useSyncExternalStore(subscribe, () => currentUnits, () => currentUnits);
}
