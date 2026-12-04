// GET /sair → encerra a sessão deste aparelho e volta para a tela de login.
import { db, lerCookie, sha256, COOKIE, cookieSessao } from '../lib/core.js';

export async function onRequest({ request, env }) {
  const token = lerCookie(request, COOKIE);
  if (token) {
    const D = await db(env);
    await D.prepare('DELETE FROM sessoes WHERE token_hash = ?').bind(await sha256(token)).run();
  }
  return new Response(null, {
    status: 302,
    headers: { Location: '/entrar/', 'Set-Cookie': cookieSessao('', 0), 'Cache-Control': 'no-store' },
  });
}
