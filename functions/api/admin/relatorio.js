// GET /api/admin/relatorio → ferramentas mais usadas, últimos acessos e últimos avisos da Hotmart.
import { db, json, agora } from '../../../lib/core.js';

export async function onRequestGet({ env }) {
  const D = await db(env);
  const desde = agora() - 30 * 864e5;
  const [ferramentas, ultimos, hotmart, resumo] = await D.batch([
    D.prepare(
      `SELECT caminho, COUNT(*) AS acessos, COUNT(DISTINCT email) AS pessoas FROM acessos
       WHERE quando > ? GROUP BY caminho ORDER BY acessos DESC LIMIT 40`
    ).bind(desde),
    D.prepare('SELECT email, caminho, quando, ip FROM acessos ORDER BY quando DESC LIMIT 100'),
    D.prepare('SELECT evento, email, produto, resultado, recebido_em FROM eventos_hotmart ORDER BY recebido_em DESC LIMIT 50'),
    D.prepare(
      `SELECT (SELECT COUNT(*) FROM assinantes WHERE status = 'ativo') AS ativos,
              (SELECT COUNT(*) FROM assinantes WHERE status <> 'ativo') AS inativos,
              (SELECT COUNT(DISTINCT email) FROM acessos WHERE quando > ?) AS usaram_30d`
    ).bind(desde),
  ]);
  // Limpeza: guarda só 180 dias de registro de acessos.
  await D.prepare('DELETE FROM acessos WHERE quando < ?').bind(agora() - 180 * 864e5).run();
  return json({
    resumo: resumo.results[0],
    ferramentas: ferramentas.results,
    ultimos: ultimos.results,
    hotmart: hotmart.results,
  });
}
