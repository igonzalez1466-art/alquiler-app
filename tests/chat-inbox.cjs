const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');
const assert = require('node:assert/strict');

const root = path.resolve(__dirname, '..');
const requests = [];
let conversationQuery;
let fixtures = [];
const db = {
  conversation: { findMany: async query => { conversationQuery = query; return fixtures; } },
  message: { count: async ({ where }) => { requests.push(where); return where.conversationId === 'first' ? 2 : 1; } },
};

function load(file, mocks) {
  const exports = {};
  vm.runInNewContext(ts.transpileModule(fs.readFileSync(path.join(root, file), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText, { exports, Date, require: id => mocks[id] ?? {} });
  return exports;
}

(async () => {
  const { countChatUnread } = load('app/lib/chatUnread.ts', { '@/app/lib/prisma': { prisma: db } });
  const date = new Date('2026-12-01T10:00:00Z');
  const first = {
    id: 'first', buyerId: 'buyer', sellerId: 'seller', buyerLastReadAt: date, sellerLastReadAt: null,
    createdAt: date, status: 'OPEN', closedReason: null, booking: null,
    buyer: { id: 'buyer', name: 'Buyer' }, seller: { id: 'seller', name: 'Seller' },
    listing: { title: 'Kurtka', isDraft: false, available: true, moderationBlockedAt: null,
      user: { marketplaceSuspendedAt: null }, images: [{ url: '/photo.jpg' }] },
    messages: [{ senderId: 'buyer', text: 'My most recent reply', createdAt: new Date('2026-12-01T11:00:00Z') }],
  };

  assert.equal(await countChatUnread('stranger', first), 0);
  assert.equal(requests.length, 0);
  assert.equal(await countChatUnread('buyer', first), 2);
  assert.equal(requests[0].senderId, 'seller');
  assert.equal(requests[0].createdAt.gt, date);
  await countChatUnread('seller', first);
  assert.equal(requests[1].senderId, 'buyer');
  assert.equal(requests[1].createdAt, undefined);

  const { getChatInbox, chatListingPhoto } = load('app/chat/inboxData.ts', {
    '@/app/lib/prisma': { prisma: db },
    '@/app/lib/chatUnread': { countChatUnread },
    '@/app/lib/chatAccess': { chatBookingSelect: {}, isChatClosed: c => c.status === 'CLOSED' },
    '@/app/lib/rentalCalendarDate': { formatRentalDateRange: () => '1–3 grudnia' },
    '@/app/lib/chatDateTime': { formatChatDateTime: () => 'Dzisiaj 11:00' },
  });
  fixtures = [
    { ...first, id: 'second', status: 'CLOSED', messages: [], listing: { ...first.listing, moderationBlockedAt: date } },
    { ...first, id: 'foreign', buyerId: 'another', sellerId: 'stranger' },
    first,
  ];
  const items = await getChatInbox('buyer', 'second');
  assert.equal(items.length, 2);
  assert.equal(items[0].id, 'first');
  assert.equal(items[0].unread, 2, 'An own latest reply does not erase unread incoming messages');
  assert.equal(items[0].photo, '/photo.jpg');
  assert.equal(items[1].photo, null);
  assert.equal(items[1].closed, true);
  assert.equal(conversationQuery.where.AND[0].OR[0].buyerId, 'buyer');
  assert.equal(conversationQuery.where.AND[1].OR[2].id, 'second');
  assert.equal(chatListingPhoto({ ...first.listing, isDraft: true }), null);
  assert.equal(chatListingPhoto({ ...first.listing, user: { marketplaceSuspendedAt: date } }), null);
  assert.equal(chatListingPhoto({ ...first.listing, images: [] }), null);
  console.log('PASS chat inbox: role-scoped unread counts, own latest reply, active empty thread, photo moderation and private access.');
})().catch(error => { console.error(error); process.exitCode = 1; });
