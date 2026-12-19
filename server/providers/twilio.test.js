import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { createTwilioProvider } from "./twilio.js";

test("Twilio webhook signature accepts authentic parameters only", () => {
  const token = "test-twilio-auth-token";
  const url = "https://inbox.example/webhooks/twilio/sms";
  const params = {
    Body: "A private test message",
    From: "+17605550123",
    MessageSid: "SM1234567890",
    To: "+15555550123",
  };
  const suffix = Object.keys(params).sort().map(key => key + params[key]).join("");
  const signature = crypto.createHmac("sha1", token).update(url + suffix).digest("base64");
  const provider = createTwilioProvider({
    accountSid: "AC123",
    authToken: token,
    fromNumber: "+15555550123",
    webhookUrl: url,
  });

  assert.equal(provider.verifyWebhook(params, signature), true);
  assert.equal(provider.verifyWebhook({ ...params, Body: "tampered" }, signature), false);
  assert.equal(provider.verifyWebhook(params, ""), false);
});

test("Twilio provider refuses to send while unconfigured", async () => {
  const provider = createTwilioProvider({
    accountSid: "",
    authToken: "",
    fromNumber: "",
    webhookUrl: "",
  });
  assert.equal(provider.configured, false);
  await assert.rejects(provider.sendMessage("+17605550123", "test"));
});
