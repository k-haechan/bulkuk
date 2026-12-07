import { describe, expect, it } from "vitest";
import {
  calculateHaversineDistanceMeters,
  isValidCoordinates,
  verifyGpsWithinRadius,
} from "./verify";

describe("GPS Haversine distance & radius verification", () => {
  const STORE = { latitude: 37.5085, longitude: 127.1095 };

  it("returns 0m for identical coordinates", () => {
    expect(calculateHaversineDistanceMeters(STORE, STORE)).toBe(0);
  });

  it("approves coordinates inside allowed radius (e.g. ~22m <= 40m)", () => {
    const res = verifyGpsWithinRadius({
      userLatitude: 37.5087,
      userLongitude: 127.1095,
      storeLatitude: STORE.latitude,
      storeLongitude: STORE.longitude,
      allowedRadiusM: 40,
    });

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.distanceM).toBeGreaterThan(15);
      expect(res.distanceM).toBeLessThan(30);
      expect(res.allowedRadiusM).toBe(40);
    }
  });

  it("rejects coordinates outside allowed radius with OUT_OF_RADIUS and measured distance", () => {
    // ~78m north of store
    const res = verifyGpsWithinRadius({
      userLatitude: 37.5092,
      userLongitude: 127.1095,
      storeLatitude: STORE.latitude,
      storeLongitude: STORE.longitude,
      allowedRadiusM: 40,
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe("OUT_OF_RADIUS");
      expect(res.distanceM).toBeGreaterThan(70);
      expect(res.distanceM).toBeLessThan(85);
      expect(res.allowedRadiusM).toBe(40);
    }
  });

  it("rejects out-of-range or NaN coordinates", () => {
    expect(isValidCoordinates(91, 127)).toBe(false);
    expect(isValidCoordinates(37, 181)).toBe(false);
    expect(isValidCoordinates(Number.NaN, 127)).toBe(false);
    expect(isValidCoordinates(37.5, 127.1)).toBe(true);

    const res = verifyGpsWithinRadius({
      userLatitude: Number.POSITIVE_INFINITY,
      userLongitude: 127.1,
      storeLatitude: STORE.latitude,
      storeLongitude: STORE.longitude,
      allowedRadiusM: 40,
    });
    expect(res).toEqual({
      ok: false,
      code: "INVALID_COORDINATES",
      distanceM: null,
      allowedRadiusM: 40,
    });
  });
});
