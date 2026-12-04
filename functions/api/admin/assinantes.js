// Painel do administrador (a trava em _middleware.js só deixa passar e-mails de ADMIN_EMAILS).
// GET  /api/admin/assinantes → lista de assinantes com aparelhos e último acesso
// POST /api/admin/assinantes { texto, acao: 'ativar' | 'desativar' | 'remover' | 'desconectar' }
//      `texto` pode ser qualquer texto (lista, CSV exportado da Hotmart): os e-mails são extraídos.
import { db, json, normalizarEmail, emailValido, agora } from '../../../lib/core.js';

export async function onRequestGet({ env }) {
  const D = await db(env);
  const { results } = await D.prepare(
    `SELECT a.email, a.nome, a.status, a.origem, a.ultimo_evento, a.atualizado_em,
       (SELECT COUNT(*) FROM sessoes s WHERE s.email = a.email) AS aparelhos,
       (SELECT MAX(quando) FROM acessos x WHERE x.email = a.email) AS ultimo_acesso,
       (SELECT COUNT(*) FROM acessos x WHERE x.email = a.email AND x.quando > ?) AS acessos_30d,
       (SELECT COUNT(DISTINCT ip) FROM acessos x WHERE x.email = a.email AND x.quando > ?) AS ips_30d
     FROM assinantes a ORDER BY a.status, a.email`
  ).bind(agora() - 30 * 864e5, agora() - 30 * 864e5).all();
  return json({ assinantes: results });
}

export async function onRequestPost({ request, env }) {
  let corpo;
  try { corpo = await request.json(); } catch { return json({ erro: 'requisicao_invalida' }, 400); }
  const acao = corpo.acao;
  const emails = [...new Set((String(corpo.texto || '').match(/[^\s,;"'<>()]+@[^\s,;"'<>()]+\.[a-z]{2,}/gi) || [])
    .map(normalizarEmail).filter(emailValido))];
  if (!emails.length) return json({ erro: 'nenhum_email' }, 400);

  const D = await db(env);
  const t = agora();
  const ops = [];
  for (const e of emails) {
    if (acao === 'ativar') {
      ops.push(D.prepare(
        `INSERT INTO assinantes (email, status, origem, criado_em, atualizado_em) VALUES (?, 'ativo', 'manual', ?, ?)
         ON CONFLICT(email) DO UPDATE SET status = 'ativo', atualizado_em = excluded.atualizado_em`
      ).bind(e, t, t));
    } else if (acao === 'desativar') {
      ops.push(D.prepare(`UPDATE assinantes SET status = 'inativo', atualizado_em = ? WHERE email = ?`).bind(t, e));
      ops.push(D.prepare('DELETE FROM sessoes WHERE email = ?').bind(e));
    } else if (acao === 'remover') {
      ops.push(D.prepare('DELETE FROM assinantes WHERE email = ?').bind(e));
      ops.push(D.prepare('DELETE FROM sessoes WHERE email = ?').bind(e));
    } else if (acao === 'desconectar') {
      ops.push(D.prepare('DELETE FROM sessoes WHERE email = ?').bind(e));
    } else {
      return json({ erro: 'acao_invalida' }, 400);
    }
  }
  await D.batch(ops);
  return json({ ok: true, quantidade: emails.length });
}
