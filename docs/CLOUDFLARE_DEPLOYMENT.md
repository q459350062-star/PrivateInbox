# PrivateInbox — Cloudflare Worker + D1 部署指南（推荐路径）

本路径使用 Cloudflare Workers + D1，运行在免费额度内，适合长期个人使用的私有短信收件箱。

## 设计目标

- 只接收**你自己拥有并已开通入站 SMS** 的号码
- 消息体使用 AES-256-GCM 加密存储（密钥只存在 Worker Secret）
- 登录使用强密码 + 签名 HttpOnly Session + CSRF
- Webhook 强制校验 SignalWire 签名
- 自动清理 30 天前消息 + 登录限流记录
- 不在浏览器暴露任何密钥

> 注意：本系统无法绕过短视频等平台的设备指纹、号码信誉、行为风控。它只负责安全地接收和展示验证码。

## 前置条件

1. Cloudflare 账号（免费即可）
2. 已安装 [Wrangler](https://developers.cloudflare.com/workers/wrangler/install-and-update/)（`npm i -g wrangler`）
3. 一个能接收 SMS 的 US 号码（SignalWire / Twilio 等，需在控制台确认 Messaging 已开启）
4. 本地生成密钥的能力

## 一次性初始化

```bash
cd worker

# 1. 创建 D1 数据库
wrangler d1 create privateinbox
# 把返回的 database_id 填进 wrangler.jsonc

# 2. 应用 schema
wrangler d1 execute privateinbox --file=./schema.sql --remote

# 3. 生成密钥（保存好离线备份！丢失后旧消息无法解密）
# 会话密钥（建议 32+ 随机字节转文本）
openssl rand -base64 48

# 消息加密密钥（必须是 64 位十六进制 = 32 字节）
openssl rand -hex 32

# 4. 设置 Worker Secrets
wrangler secret put INBOX_PASSWORD          # 登录密码，建议 16+ 字符
wrangler secret put SESSION_SECRET         # 上面生成的会话密钥
wrangler secret put MESSAGE_ENCRYPTION_KEY_HEX  # 64 hex 字符
wrangler secret put SIGNALWIRE_SIGNING_KEY # 你的 SignalWire signing key
wrangler secret put SIGNALWIRE_WEBHOOK_URL # 部署后完整的 webhook URL，例如 https://your-worker.your-subdomain.workers.dev/webhooks/signalwire
```

## 部署

```bash
cd worker
wrangler deploy
```

部署后记录 Worker 的公开 URL。

## 配置号码

在 D1 中插入你拥有的号码（必须与 SignalWire 控制台一致）：

```sql
INSERT INTO inbox_numbers (phone_number, label)
VALUES ('+1XXXXXXXXXX', 'Primary');
```

可在 Cloudflare Dashboard → D1 → 执行 SQL，或：

```bash
wrangler d1 execute privateinbox --command="INSERT INTO inbox_numbers (phone_number, label) VALUES ('+1XXXXXXXXXX', 'Primary');" --remote
```

然后在 SignalWire 控制台把该号码的 Inbound SMS Webhook 指向：

`https://<你的worker域名>/webhooks/signalwire`

**必须完全一致**（协议、域名、路径）。

## 安全检查清单（部署前必做）

- [ ] 所有 Secret 都已通过 `wrangler secret put` 设置，未写进代码或仓库
- [ ] `MESSAGE_ENCRYPTION_KEY_HEX` 已离线备份
- [ ] 登录密码足够长且唯一
- [ ] 测试：从另一部手机发短信到你的号码，确认能在 inbox 中看到（且号码被遮罩）
- [ ] 测试：错误密码无法登录；未登录无法访问 `/api/messages`
- [ ] 测试：伪造 webhook 请求被拒绝
- [ ] 确认 CSP、HSTS、HttpOnly、SameSite=Strict 已生效（浏览器开发者工具检查）

## 日常维护

- 消息自动在 30 天后删除（`scheduled` 触发器）
- 如需更换加密密钥：必须先导出并重新加密现有消息，否则旧数据永久丢失
- 定期在 Cloudflare Dashboard 查看 Workers 与 D1 用量（免费额度有日限额）
- 建议定期更换 `INBOX_PASSWORD` 和 `SESSION_SECRET`

## 本地开发与测试

```bash
cd worker
# 语法与单元测试
node --check src/index.js
node --test

# Schema 兼容性
python -c "
import sqlite3
from pathlib import Path
db = sqlite3.connect(':memory:')
db.executescript(Path('schema.sql').read_text())
print('OK')
"
```

真实 D1 集成测试需要绑定真实（或本地 miniflare）数据库，目前 CI 使用 SQLite 做 schema 验证，足以捕获大部分结构错误。

## 故障排查

| 现象 | 可能原因 |
|------|----------|
| 收不到短信 | 号码未开通 Messaging / Webhook URL 不一致 / 签名校验失败 |
| 登录后看不到消息 | 加密密钥错误 / 旧明文消息未迁移 |
| 503 Message decryption unavailable | `MESSAGE_ENCRYPTION_KEY_HEX` 缺失或格式错误 |
| 401 频繁出现 | Session 过期或 CSRF 失败 |

