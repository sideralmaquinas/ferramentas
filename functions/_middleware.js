// Trava de acesso: tudo do site exige sessão de assinante ativo,
// exceto a tela de login, as rotas de login/webhook e os ícones do app.
import { sessaoValida, db, agora, ipDe, json } from '../lib/core.js';

const PUBLICO = [
  /^\/entrar\/?$/,
  /^\/entrar\/index\.html$/,
  /^\/api\/(codigo|entrar|hotmart)\/?$/,
  /^\/capas\/logo\.png$/,
  /^\/icones\//,
  /^\/manifest\.webmanifest$/,
  /^\/robots\.txt$/,
  /^\/favicon\.ico$/,
];

function ehPagina(caminho) {
  return caminho.endsWith('/') || caminho.endsWith('.html');
}

export async function onRequest(ctx) {
  const { request, env } = ctx;
  const url = new URL(request.url);
  const caminho = url.pathname;

  if (PUBLICO.some((r) => r.test(caminho))) {
    const resp = await ctx.next();
    return comCabecalhos(resp, false);
  }

  let sessao;
  try {
    sessao = await sessaoValida(env, request);
  } catch (e) {
    return new Response('Erro de configuração do servidor: ' + e.message, { status: 500 });
  }

  if (!sessao) {
    if (caminho.startsWith('/api/')) return json({ erro: 'nao_autenticado' }, 401);
    if (!ehPagina(caminho)) return new Response('Acesso restrito aos assinantes do Sideral Club.', { status: 401 });
    const volta = caminho + url.search;
    return Response.redirect(new URL('/entrar/?volta=' + encodeURIComponent(volta), url).toString(), 302);
  }

  if ((caminho.startsWith('/admin') || caminho.startsWith('/api/admin')) && !sessao.admin) {
    return caminho.startsWith('/api/') ? json({ erro: 'sem_permissao' }, 403)
      : new Response('Área restrita ao administrador.', { status: 403 });
  }

  ctx.data.sessao = sessao;

  if (request.method === 'GET' && ehPagina(caminho) && !caminho.startsWith('/admin')) {
    ctx.waitUntil(
      db(env).then((D) =>
        D.prepare('INSERT INTO acessos (email, caminho, quando, ip) VALUES (?, ?, ?, ?)')
          .bind(sessao.email, caminho, agora(), ipDe(request)).run()
      ).catch(() => {})
    );
  }

  const resp = await ctx.next();
  return comCabecalhos(resp, ehPagina(caminho));
}

function comCabecalhos(resp, pagina) {
  const r = new Response(resp.body, resp);
  r.headers.set('X-Robots-Tag', 'noindex, nofollow');
  if (pagina) r.headers.set('Cache-Control', 'private, no-cache');
  else if (!r.headers.has('Cache-Control') || /public/.test(r.headers.get('Cache-Control')))
    r.headers.set('Cache-Control', 'private, max-age=3600');
  return r;
}
