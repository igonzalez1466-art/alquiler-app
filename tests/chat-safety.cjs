const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const { test } = require('node:test');
const ts = require('typescript');
const root = path.resolve(__dirname, '..');
function load(file, deps = {}, env = {}) {
  const exports = {};
  const source = fs.readFileSync(path.join(root, file), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } });
  vm.runInNewContext(compiled.outputText, { exports, process: { env }, console: { log() {}, warn() {}, error() {} }, Date, require: id => {
    if (!(id in deps)) throw new Error('Unmocked dependency: '+id);
    return deps[id];
  } });
  return exports;
}
const policy = load('app/lib/chatSafety.ts');
test('recognizes Polish and international contact data using common spellings', () => {
  for (const text of ['Mój numer +48 123 456 789', 'tel. 123-456-789', '123456789', '0048 123 456 789', '１２３４５６７８９',
    'qa@example.invalid', 'qa [at] example [dot] invalid', 'qa (małpa) example (kropka) invalid',
    'https://wa.me/example', 'https://t.me/qa', 'Napisz do mnie na WhatsApp', 'Odezwij się na Messengerze', '123\u200b456\u200b789']) {
    assert.equal(policy.detectChatSafetyReason(text), 'CONTACT', text);
  }
});
test('recognizes concrete proposals to rent or pay outside the platform', () => {
  for (const text of ['Dogadajmy się poza aplikacją', 'Wynajmijmy prywatnie', 'Zapłać gotówką przy odbiorze', 'Przelew na moje konto', 'BLIK na telefon', 'Zróbmy to bez prowizji']) {
    assert.equal(policy.detectChatSafetyReason(text), 'OFF_PLATFORM', text);
  }
});
test('allows normal rental questions, dates, prices and contact-free logistics', () => {
  for (const text of ['Czy kurtka jest dostępna?', 'Od 2026-12-20 do 2026-12-23', '22.12.2026 o 10:30', 'Rezerwacja #10170', 'Cena 90 PLN', 'Czy mogę zapłacić BLIK w aplikacji?', 'Gdzie jest odbiór osobisty?', 'Czy rozmiar 38 będzie dobry?', 'Czy wysyłka jest bez opłat?']) {
    assert.equal(policy.detectChatSafetyReason(text), null, text);
  }
});
test('only a paid or previously refunded linked booking removes prepayment restrictions', () => {
  assert.equal(policy.restrictChatBeforePayment(null), true);
  for(const paymentStatus of ['PENDING','AUTHORIZED','FAILED','CANCELLED']) assert.equal(policy.restrictChatBeforePayment({paymentStatus}), true);
  for(const paymentStatus of ['PAID','REFUNDED']) assert.equal(policy.restrictChatBeforePayment({paymentStatus}), false);
});
function harness(paymentStatus, { userId = 'buyer', closed = false, changeOnLock, recent = [], userName = "QA Sender" } = {}) {
  const calls = []; const emails = []; let recentQuery;
  const chat = { buyerId:'buyer',sellerId:'seller',booking: paymentStatus ? {paymentStatus} : null, buyer:{id:'buyer',email:'buyer@example.invalid'},seller:{id:'seller',email:'seller@example.invalid'} };
  const tx = {
    conversation: {findUnique: async ({select}) => select ? {bookingId:chat.booking?'booking':null,listingId:'listing'} : chat, update:async()=>calls.push('read-marker')},
    $queryRaw: async()=>{ calls.push('lock'); if(changeOnLock) chat.booking.paymentStatus=changeOnLock; },
    message:{findMany:async(query)=>{recentQuery=query;return [...recent].reverse().map(text=>({text}));},create:async({data})=>{calls.push('message'); return {id:'message',...data};}}
  };
  const action=load('app/chat/[id]/actions.ts',{
    '@/app/lib/chatAccess':{chatBookingSelect:{paymentStatus:true},isChatClosed:()=>closed},
    '@/app/lib/chatSafety':policy,
    '@/app/lib/prisma':{prisma:{$transaction:fn=>fn(tx)}},
    'next/cache':{revalidatePath:()=>calls.push('revalidate')},
    'next-auth/next':{getServerSession:async()=>userId?{user:{id:userId,name:userName}}:null},
    '@/auth.config':{authConfig:{}},
    '@/app/lib/pusher':{pusherServer:{trigger:async()=>calls.push('pusher')}},
    '@/app/lib/mailer':{sendMail:async mail=>{emails.push(mail);calls.push('email');}},
  },{EMAIL_ENABLED:'true',APP_URL:'http://localhost:3000'}).sendMessageAction;
  const send=async text=>action('chat',{get:()=>text});
  return {send,calls,emails,get recentQuery(){return recentQuery;}};
}
test('server rejects flagged messages in inquiry and every unpaid state without persistence or notification',async()=>{
  for(const status of [null,'PENDING','AUTHORIZED','FAILED','CANCELLED']){
    for(const text of ['qa@example.invalid','Zapłać gotówką przy odbiorze']){
      const {send,calls}=harness(status); const result=await send(text);assert.equal(result.ok,false);assert.ok(result.message);assert.deepEqual(calls,['lock']);
    }
  }
});
test('server respects the booking state under lock, handles paid and refunded delivery logistics',async()=>{
  const changed=harness('PAID',{changeOnLock:'FAILED'});assert.equal((await changed.send('123456789')).ok,false);assert.deepEqual(changed.calls,['lock']);
  for(const status of ['PAID','REFUNDED']){
    const {send,calls}=harness(status);assert.equal((await send('Mój telefon 123456789')).ok,true);assert.ok(calls.includes('message'));assert.ok(calls.includes('email'));assert.equal(calls.filter(x=>x==='message').length,1);
  }
  const ordinary=harness(null);assert.equal((await ordinary.send('Czy kurtka jest dostępna?')).ok,true);assert.ok(ordinary.calls.includes('message'));
});
test('session, conversation ownership and closed chat restrictions still apply',async()=>{
  for(const options of [{userId:null},{userId:'stranger'},{closed:true}]){
    const {send,calls}=harness('PAID',options);await assert.rejects(()=>send('123456789'));assert.ok(!calls.includes('message'));assert.ok(!calls.includes('email'));
  }
});

test('regression: staged contact and payment bypasses are rejected',()=>{
  const contact=['QA test: qa at example dot invalid','qa małpa example kropka invalid','tel. 123/456/789','123_456_789','123\u2060456\u2060789','Instagram: qa.user','Napisz na e-mail','#123456789'];
  for(const sample of contact)assert.equal(policy.detectChatSafetyReason(sample),'CONTACT',sample);
  for(const sample of ['QA test: zapłacisz mi przy odbiorze','Rozlicz się ze mną gotówką','Pay me directly','Paga en efectivo','Dogadajmy się na priv'])assert.ok(policy.detectChatSafetyReason(sample),sample);
  for(const sample of ['Umówmy się na miejscu o 12:00','12/12/2026','Czy mogę zapłacić BLIK w aplikacji?','Rezerwacja #10170','Cena 100 PLN','Odbiór osobisty w Krzykach'])assert.equal(policy.detectChatSafetyReason(sample),null,sample);
});
test('both participants cannot send staged bypass variants before payment',async()=>{
  for(const userId of ['buyer','seller'])for(const status of [null,'PENDING'])for(const sample of ['qa at example dot invalid','tel. 123/456/789','zapłacisz mi przy odbiorze']){
    const h=harness(status,{userId});assert.equal((await h.send(sample)).ok,false);assert.deepEqual(h.calls,['lock']);assert.equal(h.emails.length,0);
  }
});
test('split contacts are rejected under the conversation lock and only same-sender recent messages are queried',async()=>{
  for(const [recent,text] of [[['123','456'],'789'],[['qa at'],'example dot invalid'],[['qa@'],'example.invalid']]){
    const h=harness(null,{recent});assert.equal((await h.send(text)).ok,false);assert.deepEqual(h.calls,['lock']);assert.equal(h.recentQuery.where.senderId,'buyer');assert.equal(h.recentQuery.where.conversationId,'chat');assert.equal(h.recentQuery.take,3);assert.ok(h.recentQuery.where.createdAt.gte instanceof Date);
  }
  const h=harness(null,{recent:['Cena 90 PLN','Rezerwacja #10170']});assert.equal((await h.send('Czy odbiór o 12:00?')).ok,true);
});
test('prepayment notification includes only a link and omits sender name and message in HTML and text',async()=>{
  const h=harness('PENDING',{userName:'qa@example.invalid'});const text='Czy kurtka jest dostępna?';assert.equal((await h.send(text)).ok,true);assert.equal(h.emails.length,1);const mail=h.emails[0];assert.equal(mail.to,'seller@example.invalid');assert.doesNotMatch(mail.subject,/qa@example\.invalid/);for(const body of [mail.html,mail.text]){assert.ok(!body.includes(text));assert.match(body,/http:\/\/localhost:3000\/chat\/chat/);assert.match(body,/Otwórz czat/);}
  const paid=harness('PAID');assert.equal((await paid.send('Mój telefon 123456789')).ok,true);assert.match(paid.emails[0].html,/123456789/);assert.match(paid.emails[0].text,/123456789/);
});
test('public text guard rejects contact details and off-platform proposals in listing and request fields',()=>{
  assert.equal(policy.publicTextViolation({title:'Kurtka',description:'qa at example dot invalid'}).field,'description');
  assert.equal(policy.publicTextViolation({title:'Szukam rakiety',model:'tel. 123/456/789'}).field,'model');
  assert.equal(policy.publicTextViolation({title:'Zapłacisz mi przy odbiorze'}).field,'title');
  assert.equal(policy.publicTextViolation({title:'Rakieta tenisowa',dimensions:'68 cm',marca:'QA Bosch'}),null);
});

test('blocks spaced and reversed email addresses and phone groups hidden with filler text', async () => {
  const cases = ['qa @ g ma .com', 'q a e x a m p l e . c o m @', 'qaexample.com@', '123 abcdef 456 xyzabc 789', '123 abc 456 789'];
  for (const sample of cases) {
    assert.equal(policy.detectChatSafetyReason(sample), 'CONTACT', sample);
    for (const userId of ['buyer', 'seller']) {
      const unpaid = harness(null, { userId });
      assert.equal((await unpaid.send(sample)).ok, false);
      assert.deepEqual(unpaid.calls, ['lock']);
      assert.equal(unpaid.emails.length, 0);
      const paid = harness('PAID', { userId });
      assert.equal((await paid.send(sample)).ok, true);
    }
  }
  for (const sample of ['Czy rakieta jest dostępna?', 'Rozmiar 155 cm', 'Cena 120 PLN, odbiór o 10:30', 'Wymiary 120 x 80 x 60 cm', 'Rezerwacja #10170']) assert.equal(policy.detectChatSafetyReason(sample), null, sample);
});
