import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { AdapterTrust } from "./registry.js";

export interface TrustVerificationPolicy {
  trustedPublishers?: string[];
  requireTrustedPublisher?: boolean;
  expectedSha256?: string;
  hmacSecret?: string;
}

export interface TrustVerificationResult {
  verified: boolean;
  sha256: string;
  trustedPublisher: boolean;
  reason?: string;
}

export function computeAdapterSha256(yamlContent: string): string {
  return createHash("sha256").update(yamlContent, "utf8").digest("hex");
}

export function signAdapterHmac(yamlContent: string, secret: string): string {
  return createHmac("sha256", secret).update(yamlContent, "utf8").digest("hex");
}

export function verifyAdapterTrust(
  yamlContent: string,
  trust?: AdapterTrust,
  policy?: TrustVerificationPolicy,
): TrustVerificationResult {
  const actualSha = computeAdapterSha256(yamlContent);

  const expectedSha = policy?.expectedSha256 ?? trust?.sha256;
  if (expectedSha && expectedSha.toLowerCase() !== actualSha.toLowerCase()) {
    return {
      verified: false,
      sha256: actualSha,
      trustedPublisher: false,
      reason: `SHA-256 mismatch: expected ${expectedSha}, got ${actualSha}`,
    };
  }

  if (policy?.hmacSecret) {
    if (!trust?.signature) {
      return {
        verified: false,
        sha256: actualSha,
        trustedPublisher: false,
        reason: "Missing adapter signature",
      };
    }
    const expectedSig = signAdapterHmac(yamlContent, policy.hmacSecret);
    const a = Buffer.from(trust.signature, "hex");
    const b = Buffer.from(expectedSig, "hex");
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      return {
        verified: false,
        sha256: actualSha,
        trustedPublisher: false,
        reason: "Invalid adapter HMAC signature",
      };
    }
  }

  const publisher = trust?.publisher;
  const trustedPublisher = Boolean(
    trust?.trustedPublisher ||
      (publisher && policy?.trustedPublishers?.includes(publisher)),
  );

  if (policy?.requireTrustedPublisher && !trustedPublisher) {
    return {
      verified: false,
      sha256: actualSha,
      trustedPublisher: false,
      reason: `Untrusted publisher: ${publisher ?? "unknown"}`,
    };
  }

  return {
    verified: true,
    sha256: actualSha,
    trustedPublisher,
  };
}
