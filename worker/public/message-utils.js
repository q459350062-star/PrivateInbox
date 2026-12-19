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
  ["OpenAI", /\\bopenai\\b|\\bchatgpt\\b/i],
  ["LinkedIn", /\\blinkedin\\b/i],
  ["Threads", /\\bthreads\\b/i],
  ["Pinterest", /\\bpinterest\\b/i],
  ["Twitch", /\\btwitch\\b/i],
  ["Spotify", /\\bspotify\\b/i],
  ["Steam", /\\bsteam\\b/i],
  ["PayPal", /\\bpaypal\\b/i],
  ["Venmo", /\\bvenmo\\b/i],
  ["Cash App", /\\bcash ?app\\b/i],
  ["Stripe", /\\bstripe\\b/i],
  ["Zoom", /\\bzoom\\b/i],
  ["Slack", /\\bslack\\b/i],
  ["Lyft", /\\blyft\\b/i],
  ["DoorDash", /\\bdoordash\\b/i],
  ["Airbnb", /\\bairbnb\\b/i]
];

const CODE_TERMS = /verification code|security code|confirmation code|login code|passcode|one[- ]time (?:password|code)|verification pin|\\botp\\b|验证码|校验码|动态码|登录码|認証コード|確認コード|認証番号|código de verificación|código de seguridad|code de vérification|codice di verifica|bestätigungscode|einmalcode|رمز التحقق/i;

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
