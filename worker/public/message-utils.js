const PLATFORM_RULES = [
  ["TikTok", /\\btiktok\\b/i],
  ["Instagram", /\\binstagram\\b/i],
  ["Facebook / Meta", /\\bfacebook\\b|\\bmeta\\b/i],
  ["Google / YouTube", /\\bgoogle\\b|\\byoutube\\b/i],
  ["WhatsApp", /\\bwhatsapp\\b/i],
  ["Telegram", /\\btelegram\\b/i],
  ["Discord", /\\bdiscord\\b/i],
  ["X", /\\b(?:x\\.com|twitter)\\b/i],
  ["Apple", /\\bapple\\b|\\bicloud\\b/i],
  ["Microsoft", /\\bmicrosoft\\b|\\boutlook\\b/i],
  ["Amazon", /\\bamazon\\b/i],
  ["Snapchat", /\\bsnapchat\\b/i],
  ["Reddit", /\\breddit\\b/i],
  ["Uber", /\\buber\\b/i],
  ["OpenAI", /\\bopenai\\b|\\bchatgpt\\b/i]
];
const CODE_TERMS = /verification code|security code|one[- ]time (?:password|code)|\\botp\\b|验证码|校验码|动态码|登录码|認証コード|確認コード|código de verificación|código de seguridad/i;

export function detectPlatform(message) {
  const source = [message?.from, message?.body].filter(Boolean).join(" ");
  return PLATFORM_RULES.find(([, pattern]) => pattern.test(source))?.[0] || "其他 / 未识别";
}

export function extractVerificationCode(body) {
  const text = String(body ?? "");
  const term = CODE_TERMS.exec(text);
  if (!term) return null;
  const candidates = [...text.matchAll(/(?:^|\\D)(\\d{4,8})(?!\\d)/g)]
    .map(match => ({ code: match[1], index: match.index + match[0].indexOf(match[1]) }));
  if (!candidates.length) return null;
  candidates.sort((a, b) => Math.abs(a.index - term.index) - Math.abs(b.index - term.index));
  return candidates[0].code;
}
