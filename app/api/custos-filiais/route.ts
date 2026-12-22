import { timingSafeEqual } from 'node:crypto';
import { env } from '../../../server/runtime';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Item = { unit: string; amount: number; date?: string; referenceMonth?: string; month?: string; kind?: string; category?: string; name?: string; description?: string; cancelled?: boolean };
type Pessoa = {id:string; name:string; unit:string; salary:number; active:boolean; admission?:string; compensationType?:string};
type Folha = {employee:string; unit:string; month:string; salary:number; grams?:number|null; rate?:number; compensationType?:string};
type Fixo = {descricao:string; valorCentavos:number; somenteMes?:string};
type Financeiro = {
  units: { id: string; name: string; city?: string; type: string }[];
  categories: { id: string; name: string }[];
  bills: Item[];
  employees: Pessoa[];
  payroll: Folha[];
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
  const texto = (r:Item) => normalizar([r.name,r.description,categorias.get(r.category || '')].filter(Boolean).join(' '));
  const contas = s.bills.filter(r => !r.cancelled && (r.referenceMonth || r.month || r.date?.slice(0,7)) === mes);
  const folha = s.payroll.filter(p => p.month === mes);
  const ids = new Set(folha.map(p=>p.employee));
  for (const e of s.employees) {
    if (e.active && e.admission && e.admission.slice(0,7)<=mes && !ids.has(e.id))
      folha.push({employee:e.id, unit:e.unit, month:mes, salary:e.salary, compensationType:e.compensationType});
  }
  const soma = (itens:Item[]) => itens.reduce((n,r)=>n+r.amount,0);
  const unidades = s.units.filter(u => u.type === 'Filial').map(u => {
    const locais = contas.filter(r => r.unit===u.id && !/\b(comiss(?:ao|oes)|salarios?|folha de pagamento|pro[ -]?labore|vale salarial|adiantamento salarial)\b/.test(texto(r)) &&
      !/\b(anuncios?|trafego pago|meta ads|facebook ads|google ads)\b/.test(texto(r)));
    const salarios = folha.filter(p=>p.unit===u.id);
    const fixo = salarios.reduce((n,p)=>n+p.salary,0);
    const variaveis = salarios.filter(p=>p.compensationType!=='fixed');
    const comissao = variaveis.length && variaveis.every(p=>p.grams!=null && p.rate!=null)
      ? variaveis.reduce((n,p)=>n+Math.round(p.grams!*p.rate!/1000),0) : null;
    const valorContas=soma(locais);
    return {nome:u.name,cidade:u.city,contasCentavos:valorContas,salarioCentavos:fixo,comissaoCentavos:comissao,
      centavos:valorContas+fixo,lancamentos:locais.length+salarios.length};
  });
  const bases=new Set(s.units.filter(u=>u.type==='Matriz').map(u=>u.id));
  const daBase=contas.filter(r=>bases.has(r.unit));
  const matriz:Fixo[]=[];
  const pendentes:string[]=[];
  for (const [descricao,regex] of [['Aluguel da matriz',/\baluguel\b/],['Laminador',/\blaminador\b/],
    ['Técnico de segurança',/\btec(?:nico|nica)?\b.*\bseguranca\b|seguranca do trabalho/]] as const) {
    const linhas=daBase.filter(b=>regex.test(texto(b)));
    if(linhas.length)matriz.push({descricao,valorCentavos:soma(linhas)});else pendentes.push(descricao);
  }
  for (const [nome,regex] of [['Ariel',/\bariel\b/],['Alife',/\b(?:alife|alif)\b/],['André',/\bandre\b/],['Natan',/\b(?:natan|nathan)\b/]] as const) {
    const pessoas=folha.filter(p=>bases.has(p.unit) && regex.test(normalizar(s.employees.find(e=>e.id===p.employee)?.name || '')));
    const obrigacoes=daBase.filter(b=>regex.test(texto(b)) && /\b(?:salarios?|pro[ -]?labore)\b/.test(texto(b)));
    const descricao='Salário de '+nome;
    if(pessoas.length===1 && pessoas[0].salary>0)matriz.push({descricao,valorCentavos:pessoas[0].salary});
    else if(obrigacoes.length)matriz.push({descricao,valorCentavos:soma(obrigacoes)});
    else pendentes.push(descricao);
  }
  if(mes==='2027-01') matriz.push({descricao:'Advogado',valorCentavos:750000,somenteMes:mes});
  return json({mes,unidades,matriz,pendentes});
}
