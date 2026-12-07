const EARTH_RADIUS_M = 6_371_000;

export interface GpsCoordinate {
  latitude: number;
  longitude: number;
}

export interface GpsVerifyInput {
  userLatitude: number;
  userLongitude: number;
  storeLatitude: number;
  storeLongitude: number;
  allowedRadiusM: number;
}

export type GpsVerifyResult =
  | {
      ok: true;
      distanceM: number;
      allowedRadiusM: number;
    }
  | {
      ok: false;
      code: "INVALID_COORDINATES" | "OUT_OF_RADIUS";
      distanceM: number | null;
      allowedRadiusM: number;
    };

export function isValidLatitude(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= -90 &&
    value <= 90
  );
}

export function isValidLongitude(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isFinite(value) &&
    value >= -180 &&
    value <= 180
  );
}

export function isValidCoordinates(
  latitude: unknown,
  longitude: unknown,
): boolean {
  return isValidLatitude(latitude) && isValidLongitude(longitude);
}

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

/**
 * Calculates great-circle distance in meters between two WGS84 coordinates using the Haversine formula.
 * Rounded to 1 decimal place for consistent storage and UI display.
 */
export function calculateHaversineDistanceMeters(
  from: GpsCoordinate,
  to: GpsCoordinate,
): number {
  const dLat = toRadians(to.latitude - from.latitude);
  const dLng = toRadians(to.longitude - from.longitude);
  const lat1 = toRadians(from.latitude);
  const lat2 = toRadians(to.latitude);

  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const a =
    sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));

  return Math.round(EARTH_RADIUS_M * c * 10) / 10;
}

/**
 * Verifies user GPS coordinates against store coordinates and allowed radius (30~50m, default 40m).
 * Shared across POST /api/attendance/verify-gps, openStore (OWNER), and closeStore (MANAGER solo close).
 */
export function verifyGpsWithinRadius(input: GpsVerifyInput): GpsVerifyResult {
  const allowedRadiusM = Math.round(input.allowedRadiusM);

  if (
    !isValidCoordinates(input.userLatitude, input.userLongitude) ||
    !isValidCoordinates(input.storeLatitude, input.storeLongitude) ||
    !Number.isFinite(input.allowedRadiusM) ||
    allowedRadiusM <= 0
  ) {
    return {
      ok: false,
      code: "INVALID_COORDINATES",
      distanceM: null,
      allowedRadiusM: Number.isFinite(allowedRadiusM) ? allowedRadiusM : 40,
    };
  }

  const distanceM = calculateHaversineDistanceMeters(
    { latitude: input.userLatitude, longitude: input.userLongitude },
    { latitude: input.storeLatitude, longitude: input.storeLongitude },
  );

  if (distanceM > allowedRadiusM) {
    return {
      ok: false,
      code: "OUT_OF_RADIUS",
      distanceM,
      allowedRadiusM,
    };
  }

  return {
    ok: true,
    distanceM,
    allowedRadiusM,
  };
}
