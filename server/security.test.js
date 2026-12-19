import test from "node:test";
import assert from "node:assert/strict";
import { createMessageCipher } from "./security.js";

test("message bodies are encrypted and decrypt only with the same server secret", () => {
  const secret = "test-secret-for-message-encryption-at-least-32-bytes";
  const cipher = createMessageCipher(secret);
  const plainText = "Your private verification code is 123456";
  const stored = cipher.encryptMessage(plainText);

  assert.match(stored, /^v1\./);
  assert.equal(stored.includes(plainText), false);
  assert.equal(cipher.decryptMessage(stored), plainText);
  assert.throws(() => createMessageCipher(secret + "-different").decryptMessage(stored));
});

test("legacy plaintext rows remain readable during migration", () => {
  const cipher = createMessageCipher("another-test-secret-with-more-than-32-bytes");
  assert.equal(cipher.decryptMessage("old message"), "old message");
});
