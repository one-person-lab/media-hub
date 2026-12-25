
export const SMTP_KEYS = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'SMTP_FROM']


export function mailConfigured(env = process.env) {
  return !!(env.SMTP_HOST && env.SMTP_USER && env.SMTP_PASS)
}

let transport = null


async function getTransport(env) {
  if (transport) return transport
  const mod = await import('nodemailer')
  const port = Number(env.SMTP_PORT || 465)
  
  transport = mod.createTransport({
    host: env.SMTP_HOST,
    port,
    secure: port === 465,
    auth: { user: env.SMTP_USER, pass: env.SMTP_PASS },
  })
  return transport
}


export async function sendLoginCode(to, code, env = process.env) {
  if (!mailConfigured(env)) return { ok: false, error: 'mail_not_configured' }
  try {
    const t = await getTransport(env)
    await t.sendMail({
      from: env.SMTP_FROM || env.SMTP_USER,
      to,
      subject: `${code} 是你的 Media Hub 登录码`,
      text: `${code}\n\n这是 Media Hub 创作者工作台的登录验证码，10 分钟内有效。不是你本人操作的话，忽略这封就行。`,
      html: `<div style="font:16px/1.6 -apple-system,'PingFang SC',sans-serif;color:#111">
  <p style="margin:0 0 12px">你的登录验证码：</p>
  <p style="margin:0 0 16px;font-size:32px;font-weight:700;letter-spacing:6px">${code}</p>
  <p style="margin:0;color:#666">10 分钟内有效。不是你本人操作的话，忽略这封就行。</p>
</div>`,
    })
    return { ok: true }
  } catch (e) {
    return { ok: false, error: String(e?.message || e).slice(0, 200) }
  }
}
