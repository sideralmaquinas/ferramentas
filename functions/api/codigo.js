// POST /api/codigo  { email }  → envia um código de 6 dígitos para assinante ativo.
import {
  db, json, normalizarEmail, emailValido, podeEntrar, codigoAleatorio, sha256, agora, enviarEmailCodigo,
} from '../../lib/core.js';

export async function onRequestPost({ request, env }) {
  let corpo;
  try { corpo = await request.json(); } catch { return json({ erro: 'requisicao_invalida' }, 400); }
  const email = normalizarEmail(corpo.email);
  if (!emailValido(email)) return json({ erro: 'email_invalido' }, 400);

  if (!(await podeEntrar(env, email))) return json({ erro: 'nao_assinante' }, 403);

  const D = await db(env);
  const t = agora();
  const anterior = await D.prepare('SELECT enviado_em FROM codigos WHERE email = ?').bind(email).first();
  if (anterior && t - anterior.enviado_em < 60 * 1000) {
    return json({ erro: 'aguarde', segundos: Math.ceil((60 * 1000 - (t - anterior.enviado_em)) / 1000) }, 429);
  }

  const codigo = codigoAleatorio();
  const hash = await sha256(email + ':' + codigo);
  await D.prepare(
    `INSERT INTO codigos (email, hash, expira, tentativas, enviado_em) VALUES (?, ?, ?, 0, ?)
     ON CONFLICT(email) DO UPDATE SET hash = excluded.hash, expira = excluded.expira, tentativas = 0, enviado_em = excluded.enviado_em`
  ).bind(email, hash, t + 15 * 60 * 1000, t).run();

  const envio = await enviarEmailCodigo(env, email, codigo);
  if (!envio.ok) {
    console.log('Falha ao enviar e-mail:', envio.erro);
    return json({ erro: 'falha_envio' }, 502);
  }
  return json({ ok: true });
}
