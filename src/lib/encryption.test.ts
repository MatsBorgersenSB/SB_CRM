import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  decryptToken,
  encryptToken,
  isTokenEncrypted,
  TokenDecryptionError,
} from "./encryption";

describe("MED-04 strict token decryption", () => {
  it("encrypts and decrypts tokens round-trip with enc:v1: prefix", () => {
    const secret = "eyJ0eXAiOiJKV1QiLCJhbGciOiJSUzI1NiJ9.example-token";
    const cipher = encryptToken(secret);
    assert.equal(isTokenEncrypted(cipher), true);
    assert.notEqual(cipher, secret);
    assert.equal(decryptToken(cipher), secret);
  });

  it("throws TokenDecryptionError on unprefixed plaintext strings by default", () => {
    assert.throws(
      () => decryptToken("raw-plaintext-oauth-token"),
      (err: unknown) => {
        assert.ok(err instanceof TokenDecryptionError);
        assert.match(err.message, /enc:v1:/);
        return true;
      },
    );
  });

  it("throws TokenDecryptionError on empty strings and malformed enc:v1: payloads", () => {
    assert.throws(() => decryptToken(""), TokenDecryptionError);
    assert.throws(() => decryptToken("enc:v1:only-three"), TokenDecryptionError);
    assert.throws(() => decryptToken("enc:v1:bad:bad:bad"), TokenDecryptionError);
  });

  it("throws TokenDecryptionError when ciphertext auth tag is tampered", () => {
    const cipher = encryptToken("sensitive-oauth-token");
    const parts = cipher.split(":");
    // Flip a character in the ciphertext segment
    const tamperedData =
      parts[4]![0] === "A" ? `B${parts[4]!.slice(1)}` : `A${parts[4]!.slice(1)}`;
    const tampered = [...parts.slice(0, 4), tamperedData].join(":");
    assert.throws(() => decryptToken(tampered), TokenDecryptionError);
  });

  it("allows legacy plaintext only when allowLegacyPlaintext: true is explicitly passed", () => {
    assert.equal(
      decryptToken("legacy-plaintext-token", { allowLegacyPlaintext: true }),
      "legacy-plaintext-token",
    );
  });
});
