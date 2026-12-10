import { timingSafeEqual } from "node:crypto";

/** Constant-time clientState compare; lengths must match before timingSafeEqual. */
export function matchesClientState(expected: string, provided: string): boolean {
  const expectedBuf = Buffer.from(expected, "utf8");
  const providedBuf = Buffer.from(provided, "utf8");
  if (expectedBuf.byteLength !== providedBuf.byteLength) {
    return false;
  }
  return timingSafeEqual(expectedBuf, providedBuf);
}
