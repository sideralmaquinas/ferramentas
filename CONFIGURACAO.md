# Ferramentas Sideral: área protegida para assinantes

O site agora só abre para assinantes ativos do Sideral Club. O aluno entra com o e-mail da compra na Hotmart e recebe um código de 6 números. A Hotmart avisa o sistema sozinha quando alguém compra, cancela, pede reembolso ou atrasa o pagamento.

## Como está organizado

| Pasta | O que é |
|---|---|
| `public/` | O site (as 31 ferramentas, as capas, a tela de login `entrar/` e o painel `admin/`) |
| `functions/` | A trava e as rotas do servidor (Cloudflare Pages Functions) |
| `lib/core.js` | Funções compartilhadas (sessão, banco, envio de e-mail) |

O banco de dados (Cloudflare D1) cria as tabelas sozinho no primeiro acesso.

## Configuração (uma vez só)

### 1. Resend (envio dos e-mails com o código)
1. Crie uma conta em resend.com.
2. Em **Domains**, adicione o domínio da Sideral e copie os registros DNS que ele mostrar para o painel do seu domínio. Espere ficar "Verified".
3. Em **API Keys**, crie uma chave e guarde.

### 2. Cloudflare: banco de dados
1. Crie uma conta em cloudflare.com (o plano grátis basta).
2. Vá em **Storage & Databases → D1 → Create database** e dê o nome `ferramentas-sideral`.

### 3. Cloudflare: site
1. Vá em **Workers & Pages → Create → Pages → Connect to Git** e escolha o repositório `sideralmaquinas/ferramentas`.
2. Configure o build assim:
   - **Production branch:** `main`
   - **Framework preset:** None
   - **Build command:** deixe vazio
   - **Build output directory:** `public`
3. Depois de criado, entre em **Settings → Bindings → Add → D1 database**. Preencha o nome da variável `DB` e escolha o banco `ferramentas-sideral`.
4. Em **Settings → Variables and Secrets**, adicione as variáveis abaixo. Marque como *Secret* as que contêm chave ou senha.

| Variável | Valor |
|---|---|
| `ADMIN_EMAILS` | Seu e-mail (e de quem mais cuida do painel), separados por vírgula |
| `RESEND_API_KEY` | A chave do Resend (Secret) |
| `EMAIL_REMETENTE` | Ex.: `Sideral Club <acesso@seudominio.com.br>` (precisa ser do domínio verificado no Resend) |
| `HOTMART_HOTTOK` | O Hottok da sua conta Hotmart (Secret). Veja o passo 4 |
| `HOTMART_PRODUTOS` | ID do produto Sideral Club na Hotmart. Se tiver mais de um plano/produto, separe por vírgula |
| `MAX_APARELHOS` | `2` (quantos aparelhos cada assinante pode deixar conectados ao mesmo tempo) |

5. Faça um novo deploy (**Deployments → Retry deployment**) para as variáveis valerem.

### 4. Hotmart (aviso automático)
1. Na Hotmart: **Ferramentas → Webhook (API e notificações) → Cadastrar webhook**.
2. URL: `https://SEU-SITE.pages.dev/api/hotmart` (ou o seu domínio próprio).
3. Versão **2.0.0**. Produto: o Sideral Club. Marque os eventos: Compra aprovada, Compra completa, Compra cancelada, Compra reembolsada, Chargeback, Pedido de reembolso (disputa), Compra expirada, Compra atrasada e Cancelamento de assinatura.
4. Copie o **Hottok** que aparece nessa tela para a variável `HOTMART_HOTTOK` do Cloudflare.
5. Use o botão de teste da Hotmart e confira o resultado em `/admin/` → "Avisos recebidos da Hotmart".

### 5. Importar quem já é assinante
1. Na Hotmart, exporte a lista de assinantes ativos do Sideral Club.
2. Entre em `https://SEU-SITE/admin/` com o e-mail de administrador.
3. Cole o conteúdo da planilha no campo de texto e clique em **Liberar acesso**. Os e-mails são reconhecidos automaticamente.

### 6. Desligar o link antigo
Depois de testar o site novo:
1. No GitHub: **Settings → Pages → Unpublish site** (ou mude o Source para "None").
2. **Settings → General → Change visibility → Private**. O Cloudflare continua publicando normalmente com o repositório privado.

## Regras de acesso

- **Liberam acesso:** Compra aprovada e Compra completa.
- **Bloqueiam na hora** (e desconectam todos os aparelhos): cancelamento, reembolso, chargeback, disputa, expirada, atrasada e cancelamento de assinatura. Quando o pagamento atrasado é aprovado, o acesso volta sozinho.
- Avisos repetidos ou que chegam fora de ordem são ignorados com segurança.
- Cada assinante fica conectado em até `MAX_APARELHOS` aparelhos. Ao entrar em um novo aparelho, o mais antigo é desconectado. A sessão dura 30 dias sem uso.
- O painel `/admin/` mostra os assinantes, os acessos de cada um, as ferramentas mais usadas e marca contas com muitos IPs diferentes (sinal de compartilhamento).

## Testar no computador

```bash
npm i -g wrangler
# crie um arquivo .dev.vars com: MODO_TESTE=1, ADMIN_EMAILS=..., HOTMART_HOTTOK=...
wrangler pages dev public --d1 DB=local-db
```

Com `MODO_TESTE=1` e sem `RESEND_API_KEY`, o código de acesso aparece no terminal em vez de ir por e-mail. Nunca use `MODO_TESTE` em produção.
