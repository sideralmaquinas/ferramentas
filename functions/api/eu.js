// GET /api/eu → quem está conectado (usado pela página inicial para mostrar "Sair" e o link do painel).
import { json } from '../../lib/core.js';

export async function onRequestGet({ data }) {
  const s = data.sessao;
  return json({ email: s.email, admin: s.admin });
}
