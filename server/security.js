import crypto from "node:crypto";

export function createMessageCipher(sessionSecret) {
  const key = Buffer.from(crypto.hkdfSync(
    "sha256",
    Buffer.from(sessionSecret),
    Buffer.alloc(0),
    Buffer.from("PrivateInbox message encryption v1"),
    32,
  ));

  function encryptMessage(plainText) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
    const encrypted = Buffer.concat([cipher.update(plainText, "utf8"), cipher.final()]);
    return ["v1", iv.toString("base64"), cipher.getAuthTag().toString("base64"), encrypted.toString("base64")].join(".");
  }

  function decryptMessage(value) {
    if (!value.startsWith("v1.")) return value;
    const [, ivText, tagText, dataText] = value.split(".");
    if (!ivText || !tagText || dataText === undefined) throw new Error("Invalid encrypted message.");
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, Buffer.from(ivText, "base64"));
    decipher.setAuthTag(Buffer.from(tagText, "base64"));
    return Buffer.concat([decipher.update(Buffer.from(dataText, "base64")), decipher.final()]).toString("utf8");
  }

  return { encryptMessage, decryptMessage };
}
