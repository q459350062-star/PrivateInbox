import test from "node:test";
import assert from "node:assert/strict";
import { detectPlatform, extractVerificationCode } from "../public/message-utils.js";

test("recognizes common US short-video and software platforms", () => {
  assert.equal(detectPlatform({from:"TikTok",body:"Your verification code is 123456"}), "TikTok");
  assert.equal(detectPlatform({from:"+18005550100",body:"Instagram security code: 654321"}), "Instagram");
  assert.equal(detectPlatform({from:"Google",body:"Your code is 112233"}), "Google / YouTube");
  assert.equal(detectPlatform({from:"unknown",body:"hello"}), "其他 / 未识别");
});

test("extracts a code near English and Chinese verification keywords", () => {
  assert.equal(extractVerificationCode("TikTok verification code: 123456. Expires soon."), "123456");
  assert.equal(extractVerificationCode("验证码为 908172，请勿泄露。"), "908172");
  assert.equal(extractVerificationCode("Your one-time password is 4821"), "4821");
});

test("does not mistake arbitrary numbers for verification codes", () => {
  assert.equal(extractVerificationCode("Call 1234567890 tomorrow"), null);
  assert.equal(extractVerificationCode("Your order number is 123456"), null);
});
