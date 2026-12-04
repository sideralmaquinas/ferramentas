// POST /api/hotmart → recebe o webhook (postback 2.0) da Hotmart e atualiza a lista de assinantes.
// Segurança: confere o Hottok (cabeçalho X-HOTMART-HOTTOK) com a variável HOTMART_HOTTOK.
// Filtro opcional: HOTMART_PRODUTOS = ids dos produtos do Sideral Club, separados por vírgula.
import { db, json, normalizarEmail, emailValido, iguais, agora, listaEnv } from '../../lib/core.js';

const LIBERA = new Set(['PURCHASE_APPROVED', 'PURCHASE_COMPLETE']);
const BLOQUEIA = new Set([
  'PURCHASE_CANCELED', 'PURCHASE_REFUNDED', 'PURCHASE_CHARGEBACK', 'PURCHASE_PROTEST',
  'PURCHASE_EXPIRED', 'PURCHASE_DELAYED', 'SUBSCRIPTION_CANCELLATION',
]);

export async function onRequestPost({ request, env }) {
  if (!env.HOTMART_HOTTOK) return json({ erro: 'hottok_nao_configurado' }, 500);

  const bruto = await request.text();
  let corpo;
  try { corpo = JSON.parse(bruto); } catch { return json({ erro: 'json_invalido' }, 400); }

  const hottok = request.headers.get('x-hotmart-hottok') || corpo.hottok || '';
  if (!iguais(hottok, env.HOTMART_HOTTOK)) return json({ erro: 'hottok_invalido' }, 401);

  const evento = String(corpo.event || '').toUpperCase();
  const dados = corpo.data || {};
  const email = normalizarEmail(dados.buyer?.email || dados.subscriber?.email || dados.user?.email);
  const nome = dados.buyer?.name || dados.subscriber?.name || null;
  const produto = String(dados.product?.id ?? dados.subscription?.product?.id ?? '');
  const quando = Number(corpo.creation_date) || agora();
  const id = String(corpo.id || `${evento}:${email}:${quando}`);

  const D = await db(env);
  const jaVisto = await D.prepare('SELECT id FROM eventos_hotmart WHERE id = ?').bind(id).first();
  if (jaVisto) return json({ ok: true, repetido: true });

  let resultado;
  const produtos = listaEnv(env.HOTMART_PRODUTOS);
  if (produtos.length && !produtos.includes(produto.toLowerCase())) resultado = 'ignorado_outro_produto';
  else if (!emailValido(email)) resultado = 'ignorado_sem_email';
  else if (LIBERA.has(evento)) resultado = await aplicar(D, email, nome, 'ativo', evento, quando);
  else if (BLOQUEIA.has(evento)) resultado = await aplicar(D, email, nome, 'inativo', evento, quando);
  else resultado = 'ignorado_evento';

  await D.prepare(
    'INSERT OR IGNORE INTO eventos_hotmart (id, evento, email, produto, resultado, recebido_em, payload) VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).bind(id, evento, email, produto, resultado, agora(), bruto.slice(0, 20000)).run();

  return json({ ok: true, resultado });
}

async function aplicar(D, email, nome, status, evento, quando) {
  const atual = await D.prepare('SELECT ultimo_evento_em FROM assinantes WHERE email = ?').bind(email).first();
  // Evento mais antigo que o último já aplicado (chegou fora de ordem): só registra.
  if (atual && atual.ultimo_evento_em > quando) return 'ignorado_fora_de_ordem';
  const t = agora();
  const ops = [
    D.prepare(
      `INSERT INTO assinantes (email, nome, status, origem, ultimo_evento, ultimo_evento_em, criado_em, atualizado_em)
       VALUES (?, ?, ?, 'hotmart', ?, ?, ?, ?)
       ON CONFLICT(email) DO UPDATE SET status = excluded.status, nome = COALESCE(excluded.nome, assinantes.nome),
         ultimo_evento = excluded.ultimo_evento, ultimo_evento_em = excluded.ultimo_evento_em, atualizado_em = excluded.atualizado_em`
    ).bind(email, nome, status, evento, quando, t, t),
  ];
  if (status !== 'ativo') ops.push(D.prepare('DELETE FROM sessoes WHERE email = ?').bind(email));
  await D.batch(ops);
  return status === 'ativo' ? 'liberado' : 'bloqueado';
}
