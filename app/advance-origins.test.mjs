import test from 'node:test';
import assert from 'node:assert/strict';
import {initial,apply,balance,cashSummary,summary,salaryDue,paidRecords,PAID_INTERNALLY,money} from './engine.mjs';
import {selectAdvances,advancesTotal} from './advances-view.mjs';
import {selectPaid,paymentOrigin} from './paid-view.mjs';
import {createReport,REPORTS} from './reports.mjs';
import {buildPDF} from './pdf-v13.mjs';

const month='2026-12',date='2026-11-20',actor='Financeiro';
const receipt={key:'85e08be2-7ce6-4ec8-8212-fb5376be0293',name:'vale.pdf'};

function fixture(){
 const s=initial();
 s.accounts=[
  {id:'nubank',name:'Nubank',purpose:'pay',opening:100000,date:'2026-11-01'},
  {id:'fvendas',name:'F Vendas',purpose:'pay',opening:200000,date:'2026-11-01'},
 ];
 s.employees.push({id:'e',name:'Funcionário teste',unit:'u1',active:true,salary:100000,compensationType:'fixed',admission:'2026-11-01'});
 return s;
}
function advance(s,account,description,amount='50'){
 return apply(s,'advance',{employee:'e',month,date,account,amount,description,attachment:receipt},actor);
}
const cancel=(s,table,id,reason='Registro duplicado')=>apply(s,'cancel',{table,id,reason},'revisor@example.invalid');

test('ambos os bancos debitam uma vez e valores legados continuam na mesma competência',()=>{
 let s=advance(fixture(),'nubank','Vale Nubank');
 s=advance(s,'fvendas','Vale F Vendas','75');
 assert.equal(s.movements.length,2);
 assert.deepEqual(s.accounts.map(a=>balance(s,a.id)),[95000,192500]);
 assert.deepEqual(s.advances.map(a=>paymentOrigin(s,a)),['Nubank','F Vendas']);
 assert.equal(selectPaid(s,{month,source:'internal'}).length,2);
 assert.equal(salaryDue(s,s.payroll[0]),87500);
 s=cancel(s,'advances',s.advances[0].id);
 s=cancel(s,'movements',s.movements[1].id);
 assert.deepEqual(s.accounts.map(a=>balance(s,a.id)),[100000,200000]);
 assert.equal(salaryDue(s,s.payroll[0]),100000);
 assert.equal(summary(s,month).paid,0);
 assert.ok(s.advances.every(a=>a.cancelled&&a.cancelledBy==='revisor@example.invalid'));
});

test('vale pago internamente integra folha, históricos e PDFs sem alterar caixa ou custo salarial',()=>{
 const bank=advance(fixture(),'nubank','Vale Nubank');
 const s=advance(bank,PAID_INTERNALLY,'Vale avulso','125');
 const a=s.advances.at(-1);
 assert.deepEqual(s.movements,bank.movements);
 assert.deepEqual(s.accounts.map(x=>cashSummary(s,x.id,date)),s.accounts.map(x=>cashSummary(bank,x.id,date)));
 assert.equal(a.account,undefined);
 assert.deepEqual([a.employee,a.unit,a.date,a.month,a.actor],['e','u1',date,month,actor]);
 assert.ok(Date.parse(a.createdAt));
 assert.deepEqual(a.attachment,receipt);
 assert.equal(salaryDue(s,s.payroll[0]),82500);
 assert.deepEqual(summary(s,month),{total:100000,paid:17500,pending:82500,advances:17500,gold:0,pay:295000});
 assert.equal(summary(s,'2026-11').paid,0);
 assert.equal(selectAdvances(s,{month:'2026-11'}).length,0);
 assert.deepEqual(selectAdvances(s,{month,unit:'u1',search:'Pago internamente'}),[a]);
 assert.equal(advancesTotal(selectAdvances(s,{month})),17500);
 const [payment]=selectPaid(s,{month,source:PAID_INTERNALLY});
 assert.equal(payment.id,a.id);
 assert.equal(payment.table,'advances');
 assert.deepEqual(payment.attachment,receipt);
 assert.equal(selectPaid(s,{month,unit:'u0'}).length,0);
 for(const index of [1,4]){
  const report=createReport(s,index,{month,unit:'u1'});
  assert.equal(report.sections[0].rows.length,2);
  assert.equal(report.sections[0].total,'TOTAL: '+money(17500));
  const pdf=Buffer.from(buildPDF(REPORTS[index],report)).toString('latin1');
  for(const label of ['Pago internamente','Vale avulso','Nubank','Vale Nubank',actor]) assert.ok(pdf.replace(/\) Tj[^\n]*\n.*?\(/g,' ').includes(label),label);
 }
 const cashFilters={month:'2026-11',issuedAt:new Date(date)};
 assert.deepEqual(createReport(s,3,cashFilters),createReport(bank,3,cashFilters));
 const payroll=createReport(s,7,{month});
 assert.deepEqual(payroll.sections[0].rows.find(row=>row[0]==='Saldo a pagar').slice(-1),[money(82500)]);
});

test('criação e cancelamento fora do caixa funcionam em dia fechado e guardam trilha de auditoria',()=>{
 const closed=apply(fixture(),'close',{account:'nubank',date,real:'1000'},actor);
 assert.throws(()=>advance(closed,'nubank','Vale bloqueado'),/Período encerrado/);
 assert.throws(()=>advance(closed,'conta-inexistente','Vale inválido'),/conta|accounts/i);
 const s=advance(closed,PAID_INTERNALLY,'Vale fora do caixa');
 const id=s.advances[0].id;
 assert.throws(()=>cancel(s,'advances',id,' '),/justificativa/);
 const next=cancel(s,'advances',id);
 assert.throws(()=>cancel(next,'advances',id),/já cancelado/);
 assert.deepEqual(next.movements,[]);
 assert.deepEqual(next.closings,closed.closings);
 assert.equal(salaryDue(next,next.payroll[0]),100000);
 assert.equal(advancesTotal(selectAdvances(next,{month})),0);
 assert.equal(createReport(next,4,{month}).sections[0].rows.length,0);
 assert.equal(paidRecords(next).length,0);
 const [history]=paidRecords(next,{includeCancelled:true});
 assert.deepEqual([history.actor,history.cancelledBy,history.reason,history.source],[actor,'revisor@example.invalid','Registro duplicado',PAID_INTERNALLY]);
 assert.ok(Date.parse(history.cancelledAt));
 assert.deepEqual(history.attachment,receipt);
});
