// Funções compartilhadas da área protegida (Cloudflare Pages Functions + D1).

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS assinantes (
     email TEXT PRIMARY KEY,
     nome TEXT,
     status TEXT NOT NULL DEFAULT 'ativo',
     origem TEXT,
     ultimo_evento TEXT,
     ultimo_evento_em INTEGER DEFAULT 0,
     criado_em INTEGER,
     atualizado_em INTEGER
   )`,
  `CREATE TABLE IF NOT EXISTS codigos (
     email TEXT PRIMARY KEY,
     hash TEXT NOT NULL,
     expira INTEGER NOT NULL,
     tentativas INTEGER NOT NULL DEFAULT 0,
     enviado_em INTEGER NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS sessoes (
     token_hash TEXT PRIMARY KEY,
     email TEXT NOT NULL,
     criada_em INTEGER NOT NULL,
     visto_em INTEGER NOT NULL,
     aparelho TEXT,
     ip TEXT
   )`,
  `CREATE INDEX IF NOT EXISTS idx_sessoes_email ON sessoes(email)`,
  `CREATE TABLE IF NOT EXISTS acessos (
     id INTEGER PRIMARY KEY AUTOINCREMENT,
     email TEXT NOT NULL,
     caminho TEXT NOT NULL,
     quando INTEGER NOT NULL,
     ip TEXT
   )`,
  `CREATE INDEX IF NOT EXISTS idx_acessos_quando ON acessos(quando)`,
  `CREATE TABLE IF NOT EXISTS eventos_hotmart (
     id TEXT PRIMARY KEY,
     evento TEXT,
     email TEXT,
     produto TEXT,
     resultado TEXT,
     recebido_em INTEGER,
     payload TEXT
   )`,
];

let pronto = false;

export async function db(env) {
  if (!env.DB) throw new Error('Banco D1 não configurado (binding DB).');
  if (!pronto) {
    await env.DB.batch(SCHEMA.map((s) => env.DB.prepare(s)));
    pronto = true;
  }
  return env.DB;
}

export const agora = () => Date.now();
export const DIA = 24 * 60 * 60 * 1000;
export const DURACAO_SESSAO = 30 * DIA;

export function normalizarEmail(e) {
  return String(e || '').trim().toLowerCase();
}

export function emailValido(e) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length <= 254;
}

export function listaEnv(valor) {
  return String(valor || '')
    .split(/[\s,;]+/)
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean);
}

export function ehAdmin(env, email) {
  return !!email && listaEnv(env.ADMIN_EMAILS).includes(normalizarEmail(email));
}

export async function sha256(texto) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(texto));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function tokenAleatorio(bytes = 32) {
  const a = crypto.getRandomValues(new Uint8Array(bytes));
  return [...a].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function codigoAleatorio() {
  const a = crypto.getRandomValues(new Uint32Array(1));
  return String(a[0] % 1000000).padStart(6, '0');
}

export function iguais(a, b) {
  a = String(a);
  b = String(b);
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

export function json(dados, status = 200, extra = {}) {
  return new Response(JSON.stringify(dados), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...extra },
  });
}

export function lerCookie(request, nome) {
  const c = request.headers.get('cookie') || '';
  for (const parte of c.split(/;\s*/)) {
    const i = parte.indexOf('=');
    if (i > 0 && parte.slice(0, i) === nome) return decodeURIComponent(parte.slice(i + 1));
  }
  return null;
}

export const COOKIE = 'sideral_sessao';

export function cookieSessao(token, maxAge) {
  return `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}

export function ipDe(request) {
  return request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for') || '';
}

export function aparelhoDe(request) {
  const ua = request.headers.get('user-agent') || '';
  const so = /iPad/.test(ua) ? 'iPad' : /iPhone/.test(ua) ? 'iPhone' : /Android/.test(ua) ? 'Android'
    : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : 'Outro';
  const nav = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox'
    : /Safari\//.test(ua) ? 'Safari' : 'Navegador';
  return `${so} · ${nav}`;
}

// Quem pode receber código: assinante ativo ou administrador.
export async function podeEntrar(env, email) {
  if (ehAdmin(env, email)) return true;
  const D = await db(env);
  const r = await D.prepare('SELECT status FROM assinantes WHERE email = ?').bind(email).first();
  return !!r && r.status === 'ativo';
}

// Devolve { email, admin } se a sessão do cookie é válida e o acesso continua liberado.
export async function sessaoValida(env, request) {
  const token = lerCookie(request, COOKIE);
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return null;
  const D = await db(env);
  const h = await sha256(token);
  const s = await D.prepare(
    `SELECT s.email, s.visto_em, a.status FROM sessoes s
     LEFT JOIN assinantes a ON a.email = s.email WHERE s.token_hash = ?`
  ).bind(h).first();
  if (!s) return null;
  const t = agora();
  if (t - s.visto_em > DURACAO_SESSAO) {
    await D.prepare('DELETE FROM sessoes WHERE token_hash = ?').bind(h).run();
    return null;
  }
  const admin = ehAdmin(env, s.email);
  if (!admin && s.status !== 'ativo') return null;
  if (t - s.visto_em > 10 * 60 * 1000) {
    await D.prepare('UPDATE sessoes SET visto_em = ? WHERE token_hash = ?').bind(t, h).run();
  }
  return { email: s.email, admin, tokenHash: h };
}

export function maxAparelhos(env) {
  const n = parseInt(env.MAX_APARELHOS || '2', 10);
  return Number.isFinite(n) && n > 0 ? n : 2;
}

export async function enviarEmailCodigo(env, email, codigo) {
  if (!env.RESEND_API_KEY) {
    if (env.MODO_TESTE === '1') {
      console.log(`[MODO_TESTE] código para ${email}: ${codigo}`);
      return { ok: true, teste: true };
    }
    return { ok: false, erro: 'RESEND_API_KEY não configurada' };
  }
  const remetente = env.EMAIL_REMETENTE || 'Sideral Club <acesso@sideralmaquinas.com.br>';
  const html = `
  <div style="font-family:Arial,sans-serif;background:#141414;padding:32px;color:#eee">
    <div style="max-width:440px;margin:0 auto;background:#1c1c1c;border:1px solid #2a2a2a;border-radius:14px;padding:28px">
      <p style="color:#F5A524;font-weight:bold;letter-spacing:3px;font-size:12px;margin:0 0 12px">SIDERAL CLUB</p>
      <p style="font-size:16px;margin:0 0 18px">Seu código para entrar nas Ferramentas Sideral:</p>
      <p style="font-size:38px;font-weight:bold;letter-spacing:10px;color:#fff;margin:0 0 18px">${codigo}</p>
      <p style="font-size:13px;color:#a9a49b;margin:0">O código vale por 15 minutos. Se não foi você que pediu, é só ignorar este e-mail.</p>
    </div>
  </div>`;
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: remetente,
      to: [email],
      subject: `${codigo} é seu código de acesso — Ferramentas Sideral`,
      html,
      text: `Seu código para entrar nas Ferramentas Sideral: ${codigo}\nVale por 15 minutos.`,
    }),
  });
  if (!r.ok) return { ok: false, erro: `Resend ${r.status}: ${await r.text()}` };
  return { ok: true };
}
