import test from "node:test";
import assert from "node:assert/strict";
import { detectPlatform, extractVerificationCode } from "../public/message-utils.js";

test("recognizes common US short-video and software platforms", () => {
  assert.equal(detectPlatform({from:"TikTok",body:"Your verification code is 123456"}), "TikTok");
  assert.equal(detectPlatform({from:"+18005550100",body:"Instagram security code: 654321"}), "Instagram");
  assert.equal(detectPlatform({from:"Google",body:"Your code is 112233"}), "Google / YouTube");
  assert.equal(detectPlatform({from:"unknown",body:"hello"}), "其他 / 未识别");
});

test("recognizes additional social, creator, finance and productivity services", () => {
  assert.equal(detectPlatform({from:"LinkedIn",body:"Your login code is 123456"}), "LinkedIn");
  assert.equal(detectPlatform({from:"PayPal",body:"Security code: 123456"}), "PayPal");
  assert.equal(detectPlatform({from:"Cash App",body:"Your code is 123456"}), "Cash App");
  assert.equal(detectPlatform({from:"Twitch",body:"Your verification code is 123456"}), "Twitch");
  assert.equal(detectPlatform({from:"DoorDash",body:"Your code is 123456"}), "DoorDash");
  assert.equal(detectPlatform({from:"not-tiktok.example",body:"hello"}), "其他 / 未识别");
});

test("extracts a code near multilingual verification keywords", () => {
  assert.equal(extractVerificationCode("TikTok verification code: 123456. Expires soon."), "123456");
  assert.equal(extractVerificationCode("验证码为 908172，请勿泄露。"), "908172");
  assert.equal(extractVerificationCode("Your one-time password is 4821"), "4821");
  assert.equal(extractVerificationCode("Votre code de vérification est 381729"), "381729");
  assert.equal(extractVerificationCode("Ihr Bestätigungscode lautet 772244"), "772244");
});

test("does not mistake arbitrary numbers for verification codes", () => {
  assert.equal(extractVerificationCode("Call 1234567890 tomorrow"), null);
  assert.equal(extractVerificationCode("Your order number is 123456"), null);
  assert.equal(extractVerificationCode("Account balance 123456. Thank you."), null);
});
