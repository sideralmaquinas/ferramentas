// POST /api/entrar  { email, codigo }  → confere o código e abre a sessão (cookie).
// Mantém no máximo MAX_APARELHOS sessões por e-mail: o aparelho mais antigo é desconectado.
import {
  db, json, normalizarEmail, podeEntrar, sha256, iguais, agora, tokenAleatorio,
  cookieSessao, DURACAO_SESSAO, aparelhoDe, ipDe, maxAparelhos,
} from '../../lib/core.js';

export async function onRequestPost({ request, env }) {
  let corpo;
  try { corpo = await request.json(); } catch { return json({ erro: 'requisicao_invalida' }, 400); }
  const email = normalizarEmail(corpo.email);
  const codigo = String(corpo.codigo || '').replace(/\D/g, '');
  if (!email || codigo.length !== 6) return json({ erro: 'codigo_invalido' }, 400);

  const D = await db(env);
  const t = agora();
  const reg = await D.prepare('SELECT hash, expira, tentativas FROM codigos WHERE email = ?').bind(email).first();
  if (!reg || reg.expira < t) return json({ erro: 'codigo_expirado' }, 400);
  if (reg.tentativas >= 5) {
    await D.prepare('DELETE FROM codigos WHERE email = ?').bind(email).run();
    return json({ erro: 'tentativas_esgotadas' }, 429);
  }
  const hash = await sha256(email + ':' + codigo);
  if (!iguais(hash, reg.hash)) {
    await D.prepare('UPDATE codigos SET tentativas = tentativas + 1 WHERE email = ?').bind(email).run();
    return json({ erro: 'codigo_errado', restantes: 4 - reg.tentativas }, 400);
  }
  if (!(await podeEntrar(env, email))) return json({ erro: 'nao_assinante' }, 403);

  const token = tokenAleatorio();
  const th = await sha256(token);
  const limite = maxAparelhos(env);
  await D.batch([
    D.prepare('DELETE FROM codigos WHERE email = ?').bind(email),
    D.prepare('INSERT INTO sessoes (token_hash, email, criada_em, visto_em, aparelho, ip) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(th, email, t, t, aparelhoDe(request), ipDe(request)),
    D.prepare(
      `DELETE FROM sessoes WHERE email = ? AND token_hash NOT IN
         (SELECT token_hash FROM sessoes WHERE email = ? ORDER BY visto_em DESC, criada_em DESC LIMIT ?)`
    ).bind(email, email, limite),
  ]);

  return json({ ok: true }, 200, { 'Set-Cookie': cookieSessao(token, Math.floor(DURACAO_SESSAO / 1000)) });
}
