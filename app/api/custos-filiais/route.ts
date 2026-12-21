import { timingSafeEqual } from 'node:crypto';
import { env } from '../../../server/runtime';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Item = { unit: string; amount: number; date?: string; referenceMonth?: string; month?: string; kind?: string; category?: string; name?: string; description?: string; cancelled?: boolean };
type Financeiro = {
  units: { id: string; name: string; city?: string; type: string }[];
  categories: { id: string; name: string }[];
  bills: Item[];
  movements: Item[];
  payroll: { unit: string; month: string; salary: number }[];
};
const json = (value: unknown, status = 200) => Response.json(value, {status, headers: {'Cache-Control': 'no-store'}});
const normalizar = (nome: string) => nome.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export async function GET(req: Request) {
  const key = process.env.APURACAO_CUSTOS_TOKEN;
  if (!key) return json({erro: 'Integração indisponível.'}, 503);
  const expected = Buffer.from('Bearer ' + key);
  const supplied = Buffer.from(req.headers.get('authorization') || '');
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return json({erro: 'Acesso negado.'}, 403);
  const mes = new URL(req.url).searchParams.get('mes') || '';
  if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(mes)) return json({erro: 'Competência inválida.'}, 400);
  const row = await env.DB.prepare('SELECT state FROM revisions ORDER BY revision DESC LIMIT 1').first();
  if (!row) return json({mes, unidades: []});
  const s = JSON.parse(String(row.state)) as Financeiro;
  const categorias = new Map(s.categories.map(c => [c.id, c.name]));
  const elegivel = (r: Item) => !r.cancelled && (r.referenceMonth || r.month || r.date?.slice(0,7)) === mes &&
    !/\b(comiss(?:ao|oes)|vale salarial|adiantamento salarial)\b/.test(normalizar([categorias.get(r.category || ''),r.name,r.description].filter(Boolean).join(' ')));
  const unidades = s.units.filter(u => u.type === 'Filial').map(u => {
    const contas = s.bills.filter(r => r.unit === u.id && elegivel(r));
    const despesas = s.movements.filter(r => r.unit === u.id && r.kind === 'expense' && elegivel(r));
    const folha = s.payroll.filter(r => r.unit === u.id && r.month === mes);
    const centavos = contas.reduce((n,r) => n+r.amount,0) - despesas.reduce((n,r) => n+r.amount,0) + folha.reduce((n,r) => n+r.salary,0);
    if (!Number.isSafeInteger(centavos) || centavos < 0) throw Error('Valor de custo inválido');
    return {nome:u.name, cidade:u.city, centavos, lancamentos:contas.length+despesas.length+folha.length};
  });
  return json({mes,unidades});
}
