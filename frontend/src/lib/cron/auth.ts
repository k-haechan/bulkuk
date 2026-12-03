import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Compares an incoming X-Cron-Secret header against the configured CRON_SECRET
 * using SHA-256 digest comparison to prevent timing and length side-channels.
 */
export function verifyCronSecret(
  providedSecret: string | null | undefined,
  expectedSecret: string | null | undefined,
): boolean {
  if (!providedSecret || !expectedSecret) {
    return false;
  }

  const providedDigest = createHash("sha256").update(providedSecret, "utf8").digest();
  const expectedDigest = createHash("sha256").update(expectedSecret, "utf8").digest();

  return timingSafeEqual(providedDigest, expectedDigest);
}
