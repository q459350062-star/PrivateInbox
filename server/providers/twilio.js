import crypto from "node:crypto";

export function createTwilioProvider({ accountSid, authToken, fromNumber, webhookUrl }) {
  const configured = Boolean(accountSid && authToken && fromNumber && webhookUrl);

  function verifyWebhook(params, suppliedSignature) {
    if (!authToken || !webhookUrl || !suppliedSignature) return false;
    const suffix = Object.keys(params || {}).sort()
      .map(key => key + String(params[key]))
      .join("");
    const expected = crypto.createHmac("sha1", authToken)
      .update(webhookUrl + suffix)
      .digest("base64");
    const supplied = Buffer.from(suppliedSignature);
    const calculated = Buffer.from(expected);
    return supplied.length === calculated.length &&
      crypto.timingSafeEqual(supplied, calculated);
  }

  async function sendMessage(to, body) {
    if (!configured) throw new Error("SMS provider is not configured.");
    const form = new URLSearchParams({ To: to, From: fromNumber, Body: body });
    const response = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`,
      {
        method: "POST",
        headers: {
          Authorization: "Basic " + Buffer.from(accountSid + ":" + authToken).toString("base64"),
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: form,
        signal: AbortSignal.timeout(15000),
      },
    );
    const data = await response.json();
    if (!response.ok || !data.sid) throw new Error("SMS provider rejected the message.");
    return { sid: data.sid, status: data.status || "queued" };
  }

  return { configured, verifyWebhook, sendMessage };
}
