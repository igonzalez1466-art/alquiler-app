const fs=require('fs'),path=require('path'),ts=require('typescript'),vm=require('vm'),assert=require('node:assert/strict');
const root=path.resolve(__dirname,'..'),staged=root;const f='app/lib/panelHistory.ts';const exportsObj={};const cancellationExports={};const deadlineExports={};vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root,'app/lib/renterCancellationDeadline.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,{exports:deadlineExports,Date});vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root,'app/lib/renterCancellationPolicy.ts'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS}}).outputText,{exports:cancellationExports,Date,Number,require:id=>{if(id==='./renterCancellationDeadline')return deadlineExports;if(id==='./approvalExpiry'||id==='./paymentDeadline')return {};throw Error(id);}});const AnyNull=Symbol('AnyNull');vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(staged,f),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText,{exports:exportsObj,require:id=>id==='@/app/lib/renterCancellationPolicy'?cancellationExports:({Prisma:{AnyNull}}),Intl,Date});
const {bookingPaymentPresentation,financialRows,disputeWhere,transactionWhere,pageNumber,bookingFilter,hasOpenTransactionCase,ownerRentalQuoteLabel,rentRefundSummary,rentRefundRows}=exportsObj;
function match(b,q){return Object.entries(q).every(([k,v])=>k==='AND'?v.every(x=>match(b,x)):k==='OR'?v.some(x=>match(b,x)):k==='NOT'?!match(b,v):v&&typeof v==='object'?('path'in v?(b[k]?.[v.path[0]]===v.equals):'in'in v?v.in.includes(b[k]):'not'in v?v.not===AnyNull?b[k]!=null:b[k]!==v.not:false):b[k]===v);}
const booking={id:'b',bookingNumber:10075,ownerId:'owner',renterId:'renter',deliveryIssue:null,returnIssue:null,depositClaim:null,damageClaimStatus:'NONE',deliveryConfirmationStatus:'CONFIRMED',returnConfirmationStatus:'CONFIRMED',settlementCompletedAt:null,rentAmountCents:20000,depositCents:2000,depositRetainedCents:500,depositRefundedCents:1500,depositStatus:'PARTIALLY_REFUNDED',platformFeeCents:3000,ownerPayoutCents:17000,ownerTransferId:'tr1',ownerTransferCents:17000,depositTransferId:'tr2',depositTransferredCents:500};let checks=0;
for(const patch of [{deliveryConfirmationStatus:'DISPUTED'},{returnConfirmationStatus:'DISPUTED'},{deliveryIssue:{resolvedAt:'old'}},{returnIssue:{resolvedAt:'old'}},{depositClaim:{status:'APPROVED'},settlementCompletedAt:new Date()},{damageClaimStatus:'RESOLVED'}]){assert.ok(match({...booking,...patch},disputeWhere({})));checks++;}
assert.ok(!match(booking,disputeWhere({})));checks++;
const closed={...booking,depositClaim:{status:'APPROVED'},settlementCompletedAt:new Date()};assert.ok(match(closed,disputeWhere({state:'closed'})));assert.ok(!match(closed,disputeWhere({state:'open'})));checks+=2;
for(const status of ['PENDING','DISPUTED','APPROVED']){const b={...booking,depositClaim:{status}};assert.ok(match(b,disputeWhere({state:'open'})));assert.ok(!match(b,disputeWhere({state:'closed'})));checks+=2;}
assert.ok(!match({...booking,deliveryIssue:{}},disputeWhere({kind:'return'})));checks++;
for(const role of ['owner','renter','all','invalid']){assert.ok(!match({...booking,ownerId:'someone',renterId:'someoneElse'},transactionWhere('renter',{role})));checks++;}
assert.ok(match(booking,transactionWhere('renter',{})));assert.ok(!match(booking,transactionWhere('renter',{role:'owner'})));checks+=2;
const renter=financialRows(booking,'renter');assert.ok(renter.every(([key])=>!/Prowizja|netto|saldo|przekazano/.test(key)));assert.ok(renter.some(([,amount])=>amount===1500));assert.throws(()=>financialRows(booking,'stranger'));checks+=3;
assert.equal(financialRows(booking,'owner').at(-1)[1],17500);assert.equal(financialRows({...booking,ownerTransferId:null},'owner').at(-1)[1],null);checks+=2;
assert.ok(match(booking,bookingFilter('#10075')));assert.ok(!match(booking,bookingFilter('wrong')));assert.equal(pageNumber('-1'),1);assert.equal(pageNumber('6'),6);checks+=4;
const cancelled={...booking,depositCents:0,depositStatus:'NONE',depositTransferId:null,ownerTransferId:null,ownerTransferCents:0,renterCancellation:{requestedById:'renter',amountCents:20000,status:'SUCCEEDED'}};
const cancelledRows=financialRows(cancelled,'owner');
assert.equal(cancelledRows.find(([label])=>label==='Prowizja MojaSzafa po zwrocie')[1],0);
assert.equal(cancelledRows.find(([label])=>label==='Wynagrodzenie właściciela po zwrocie')[1],0);
assert.equal(cancelledRows.at(-1)[1],0);
assert.equal(financialRows(cancelled,'renter').find(([label])=>label.includes('potwierdzony (100%)'))[1],20000);
assert.equal(cancelledRows.filter(([label])=>label.includes('Zwrot najmu')).length,1);checks+=5;

const references = [
  { number: 10152, original: [15000, 2250, 12750], refund: 15000, final: [0, 0, 0], delivery: 'DISPUTED', stages: ['DELIVERY'] },
  { number: 10153, original: [15000, 2250, 12750], refund: 4550, final: [10450, 1568, 8882], delivery: 'CONFIRMED', stages: ['DELIVERY', 'RETURN'] },
  { number: 10139, original: [35000, 5250, 29750], refund: 14000, final: [21000, 3150, 17850], delivery: 'CONFIRMED', stages: ['DELIVERY'] },
];
for (const reference of references) {
  const [rentAmountCents, platformFeeCents, ownerPayoutCents] = reference.original;
  const [remaining, fee, payout] = reference.final;
  const b = {
    ...booking, bookingNumber: reference.number, rentAmountCents, platformFeeCents, ownerPayoutCents,
    depositCents: 0, depositStatus: 'NONE', rentRefundedCents: reference.refund,
    rentSettlement: { refund: reference.refund, fee, payout }, settlementCompletedAt: new Date(),
    ownerTransferId: payout ? 'transfer' : null, ownerTransferCents: payout,
    deliveryConfirmationStatus: reference.delivery,
    incidents: reference.stages.map(stage => ({ stage, status: 'RESOLVED' })),
  };
  const summary = rentRefundSummary(b);
  assert.deepEqual({ ...summary }, { refund: reference.refund, remaining, payout, fee });
  const owner = Object.fromEntries(financialRows(b, 'owner'));
  assert.equal(owner['Pierwotny koszt najmu'], rentAmountCents);
  assert.equal(owner['Pierwotna prowizja MojaSzafa'], platformFeeCents);
  assert.equal(owner['Pierwotne wynagrodzenie właściciela'], ownerPayoutCents);
  assert.equal(owner['Koszt najmu po zwrocie'], remaining);
  assert.equal(owner['Prowizja MojaSzafa po zwrocie'], fee);
  assert.equal(owner['Wynagrodzenie właściciela po zwrocie'], payout);
  assert.equal(owner['Najem — przekazano'], payout);
  assert.deepEqual(Array.from(rentRefundRows(b, summary, false), ([, amount]) => amount), [rentAmountCents, reference.refund, remaining]);
  assert.equal(hasOpenTransactionCase(b), false);
  checks += 10;
}

const unresolvedLegacy = { ...booking, incidents: [], deliveryConfirmationStatus: 'DISPUTED' };
assert.equal(hasOpenTransactionCase(unresolvedLegacy), true);
assert.equal(hasOpenTransactionCase({ ...unresolvedLegacy, deliveryIssue: { resolvedAt: '2026-11-27' } }), false);
assert.equal(hasOpenTransactionCase({ ...unresolvedLegacy, incidents: [{ stage: 'DELIVERY', status: 'RESOLVED' }], returnConfirmationStatus: 'DISPUTED' }), true);
assert.equal(hasOpenTransactionCase({ ...booking, incidents: [{ stage: 'RETURN', status: 'AWAITING_RENTER' }] }), true);
assert.equal(rentRefundSummary({ ...booking, rentSettlement: { refund: 500, fee: 100, payout: 0 }, rentRefundedCents: 0 }), null);
const incomplete = rentRefundSummary({ ...booking, rentRefundedCents: 500, ownerTransferId: null });
assert.deepEqual({ ...incomplete }, { refund: 500, remaining: 19500, payout: null, fee: null });
checks += 6;

const unpaid = {
  ...booking, status: 'AWAITING_PAYMENT', paymentStatus: 'PENDING', paidAt: null, cancelledAt: null,
  ownerTransferId: null, ownerTransferCents: null, depositCents: 0, depositStatus: 'NONE',
  depositPaidAt: null, depositRefundId: null, depositTransferId: null, rentRefundedCents: 0,
};
const paymentStates = [
  [{ status: 'PENDING' }, 'Oczekuje na akceptację'],
  [{}, 'Oczekuje na płatność'],
  [{ paymentStatus: 'AUTHORIZED' }, 'Autoryzowana'],
  [{ paymentStatus: 'FAILED' }, 'Nieudana'],
  [{ status: 'CONFIRMED', paymentStatus: 'PAID', paidAt: new Date() }, 'Opłacona', 'Zapłacono'],
  [{ status: 'CONFIRMED', paymentStatus: 'PAID', rentRefundedCents: 500 }, 'Częściowo zwrócona', 'Zapłacono'],
  [{ status: 'CANCELLED', paymentStatus: 'REFUNDED', rentRefundedCents: 20000 }, 'Zwrócona'],
];
for (const [patch, label, totalLabel = 'Razem do zapłaty w MojaSzafa'] of paymentStates) {
  const model = bookingPaymentPresentation({ ...unpaid, ...patch });
  assert.equal(model.label, label);
  assert.equal(model.renterTotalLabel, totalLabel);
  assert.equal(model.cancelledWithoutCharge, false);
}

for (const paymentStatus of ['PENDING', 'CANCELLED', 'FAILED', 'AUTHORIZED']) {
  const b = { ...unpaid, status: 'CANCELLED', paymentStatus, cancelledAt: new Date() };
  assert.equal(bookingPaymentPresentation(b).label, 'Nie pobrano płatności');
  assert.equal(bookingPaymentPresentation(b).cancelledWithoutCharge, true);
  assert.deepEqual({ ...Object.fromEntries(financialRows(b, 'renter')) }, { 'Pierwotny koszt najmu': 20000, Pobrano: 0 });
  assert.deepEqual({ ...Object.fromEntries(financialRows(b, 'owner')) }, {
    'Pierwotny koszt najmu': 20000, 'Pierwotna prowizja MojaSzafa': 3000,
    'Pierwotne wynagrodzenie właściciela': 17000, Pobrano: 0,
  });
}

const canceledPayment = { ...unpaid, status: 'CANCELLED', paymentStatus: 'CANCELLED' };
for (const paymentEvidence of [
  { paidAt: new Date() }, { depositPaidAt: new Date() }, { depositStatus: 'REFUND_PENDING' },
  { depositRefundId: 'refund' }, { ownerTransferId: 'transfer' }, { rentRefundedCents: 500 },
  { renterCancellation: { requestedById: 'renter', amountCents: 20000, status: 'PENDING' } },
  { renterCancellation: { requestedById: 'renter', amountCents: 20000, status: 'FAILED' } },
]) {
  assert.equal(bookingPaymentPresentation({ ...canceledPayment, ...paymentEvidence }).cancelledWithoutCharge, false);
}
assert.equal(financialRows({ ...canceledPayment, rentAmountCents: null }, 'renter')[0][1], null);
assert.equal(ownerRentalQuoteLabel(unpaid), 'Przewidywane wynagrodzenie właściciela');
assert.equal(ownerRentalQuoteLabel(booking), 'Najem netto — należny');
assert.ok(Object.fromEntries(financialRows(unpaid, 'owner'))['Przewidywane wynagrodzenie właściciela']);
assert.equal(Object.fromEntries(financialRows(unpaid, 'owner'))['Najem — przekazano'], null);
checks += 50;
console.log(checks+' checks passed: authorization, role privacy, legacy/closed disputes, filters and recorded totals.');
