/**
 * Device names a person sets live in the encrypted settings blob, never in the
 * plaintext `device_name` column, which register-device rewrites on each
 * registration. Never prune by the server list: one failed read would delete all.
 */
import {
  mergeRegisterMaps,
  registerMapsEqual,
  stampAfter,
  validateRegisterMap,
  type RegisterMap,
} from './registers';

export type DeviceLabels = RegisterMap;

/** Longest label the rename field accepts. */
export const DEVICE_LABEL_MAX = 40;

/** A device id: hex from `deriveDeviceId`, with room for older forms. */
const DEVICE_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const idOk = (id: string) => DEVICE_ID_PATTERN.test(id);

/** Sanitize a raw map from a settings blob. */
export function validateDeviceLabels(raw: unknown, now = Date.now()): DeviceLabels {
  return validateRegisterMap(raw, idOk, DEVICE_LABEL_MAX, now);
}

export function mergeDeviceLabels(local: DeviceLabels, remote: DeviceLabels, now = Date.now()): DeviceLabels {
  return mergeRegisterMaps(local, remote, now);
}

export const deviceLabelsEqual = registerMapsEqual;

/** The label of one device, or null when it has none. */
export function deviceLabelOf(labels: DeviceLabels, deviceId: string): string | null {
  return labels[deviceId]?.v ?? null;
}

/**
 * The one writer. Trims the name; an empty name, or the device's own server
 * name, resets it. An unchanged value comes back as the same object, so a
 * settings write that changes nothing is a no-op.
 */
export function setDeviceLabel(
  labels: DeviceLabels,
  deviceId: string,
  name: string,
  serverName: string,
): DeviceLabels {
  if (!idOk(deviceId)) return labels;
  const trimmed = name.trim().slice(0, DEVICE_LABEL_MAX);
  const v = trimmed === '' || trimmed === serverName ? null : trimmed;
  const prev = labels[deviceId];
  if ((prev?.v ?? null) === v) return labels;
  // No register and a reset: nothing to write.
  if (!prev && v === null) return labels;
  return { ...labels, [deviceId]: { v, at: stampAfter(prev?.at) } };
}
