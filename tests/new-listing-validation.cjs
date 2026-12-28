const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const ts = require(root + '/node_modules/typescript');
const jsx = (type, props) => ({ type, props });
class FieldControl { constructor() { this.attributes = {}; this.focused = false; this.scrolled = false; } setAttribute(k, v) { this.attributes[k] = v; } scrollIntoView() { this.scrolled = true; } focus() { this.focused = true; } }
const cache = new Map();
let uploads = 0, created = 0, saved, transitions = [], states = [];
let sessionUser = 'owner', edited, invalidated = [];
const published = {
  id: 'published', userId: 'owner', title: 'Sukienka', available: false, isDraft: false, moderationBlockedAt: null,
  pricePerDay: 50, fianza: 10, metodoEnvio: 'RECOGIDA_LOCAL',
  images: [{ id: 'a', order: 0 }, { id: 'b', order: 1 }, { id: 'c', order: 2 }],
};
const reserved = [
  // Existing rentals are shorter than the new minimum and have different logistics.
  { listingId: 'published', pricePerDayCents: 4500, rentAmountCents: 13500, depositCents: 0,
    startDate: '2026-12-01', endDate: '2026-12-03', status: 'CONFIRMED', paymentStatus: 'PAID',
    ownerTransferId: 'tr_test', carrier: 'InPost', trackingNumber: '123', returnCarrier: 'Odbiór osobisty' },
  { listingId: 'published', pricePerDayCents: null, rentAmountCents: null,
    startDate: '2026-12-12', endDate: '2026-12-15', status: 'PENDING', paymentStatus: 'PENDING',
    carrier: 'Odbiór osobisty', trackingNumber: null, returnCarrier: null },
  { listingId: 'different', pricePerDayCents: null },
];
const react = {
  createContext: value => ({ Provider: 'Provider', value }),
  useContext: context => context.value,
  useRef: value => ({ current: value }),
  useState: initial => { const slot = states.length; states.push(initial); return [initial, value => { states[slot] = value; }]; },
  useTransition: () => [false, fn => { transitions.push(fn()); }],
};
let contact = { phone: '+48123456789', phoneVerifiedAt: new Date() };
const prisma = { listing: { create: async ({ data }) => { created++; saved = data; return { id: 'new', title: data.title }; } }, user: { findUnique: async () => ({ email: null, ...contact }) } };
prisma.listing.findFirst = async ({ where }) => Object.entries(where).every(([key, value]) => published[key] === value) ? published : null;
prisma.listing.update = async ({ where, data }) => {
  assert.equal(await prisma.listing.findFirst({ where }), published);
  const { images, ...values } = data;
  edited = structuredClone(data);
  Object.assign(published, values);
  published.images = published.images.filter(photo => !images.deleteMany.id.in.includes(photo.id));
  published.images.push(...images.create.map((photo, index) => ({ ...photo, id: 'new-' + index })));
};
prisma.booking = { updateMany: async ({ where, data }) => {
  for (const row of reserved) if (Object.entries(where).every(([key, value]) => row[key] === value)) Object.assign(row, data);
} };
prisma.$transaction = async fn => fn({ ...prisma, $queryRaw: async (parts, ids) =>
  parts.join('').includes('FOR SHARE') ? ids.values.map(() => ({ marketplaceSuspendedAt: null })) : [] });
function redirect(url) { const e = new Error(url); e.digest = 'NEXT_REDIRECT;' + url; throw e; }
class BrowserFormData extends FormData {
  constructor(form) { super(); if (form?.data) for (const [key, value] of form.data) this.append(key, value); }
}
function load(file) {
  file = file.split(path.sep).join("/");
  if (cache.has(file)) return cache.get(file);
  const exports = {};
  const code = ts.transpileModule(fs.readFileSync(path.join(root, file), 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true } }).outputText;
  function req(id) {
    if (id === 'react/jsx-runtime') return { jsx, jsxs: jsx };
    if (id === 'react') return react;
    if (id === 'next/link') return 'Link';
    if (id === 'next/navigation') return { redirect, notFound() { throw Error('not found'); } };
    if (id === 'next/cache') return { revalidatePath: p => invalidated.push(p) };
    if (id === '@/app/lib/identityRequirement') return { getRequiredIdentity: async () => true, accountIdentityUrl: () => '/account#tozsamosc', IDENTITY_REQUIRED_MESSAGE: 'Zweryfikuj tożsamość.' };
    if (id === '@/app/lib/szukamEnvironment') return { isSzukamEnabled: () => true };
    if (id === '@/app/lib/szukamAttributes') return load('app/lib/szukamAttributes.ts');
    if (id === '@/app/lib/polandLocation') return load('app/lib/polandLocation.ts');
    if (id === '@/app/lib/szukam') return load('app/lib/szukam.ts');
    if (id === '@/app/lib/rentalCalendarDate') return { warsawCalendarDate: () => '2026-12-22' };
    if (id === '@/app/lib/phoneVerification') return load('app/lib/phoneVerification.ts');
    if (id === '@/app/lib/prisma') return { prisma };
    if (id === '@/app/lib/auth') return { getSession: async () => sessionUser ? { user: { id: sessionUser } } : null };
    if (id === '@/app/lib/mailer') return { sendMail: async () => { throw Error('Unexpected email'); } };
    if (id === './MinimumRentalDaysField') return 'MinimumRentalDaysField';
    if (id === '@/app/lib/minimumRentalDays') return load('app/lib/minimumRentalDays.ts');
    if (id === '@/app/lib/listingCategories') return load('app/lib/listingCategories.ts');
    if (id === '@/app/lib/chatSafety') return load('app/lib/chatSafety.ts');
    if (id === '@/app/lib/listingAttributes') return load('app/lib/listingAttributes.ts');
    if (id === '@/app/lib/listingTerms') return load('app/lib/listingTerms.ts');
    if (id === '@/app/lib/privateListerDeclaration') return load('app/lib/privateListerDeclaration.ts');
    if (id === '@/app/lib/verificationPilot') return load('app/lib/verificationPilot.ts');
    if (id === '@/app/lib/marketplaceModeration') return load('app/lib/marketplaceModeration.ts');
    if (id === '@prisma/client') return require(id);
    if (id === '@/app/components/GarmentTypeFields') return 'GarmentTypeFields';
    if (id === '@/app/lib/features') return { DEPOSITS_ENABLED: false };
    if (id === '@vercel/blob') return { put: async () => { uploads++; return { url: 'https://example.test/photo.jpg' }; } };
    if (id === 'node:crypto') return require(id);
    if (['./LocationField', './PhotosField', './ListingAttributesFields'].includes(id)) return id;
    if (id.startsWith('.')) return load(path.join(path.dirname(file), id + (['./PublishForm', './ListingForm', './ListingFieldErrors', '../../new/ListingForm', '../PrivateListerDeclarationField', '../ListingTermsField'].includes(id) ? '.tsx' : '.ts')));
    throw Error(id);
  }
  vm.runInNewContext(code, { exports, require: req, FormData: BrowserFormData, File, HTMLElement: FieldControl, HTMLButtonElement: FieldControl, console, process: { env: {} } });
  cache.set(file, exports); return exports;
}
function find(node, type) {
  if (!node || typeof node !== 'object') return null;
  if (node.type === type) return node;
  const children = node.props?.children;
  for (const child of Array.isArray(children) ? children : [children]) { const found = find(child, type); if (found) return found; }
  return null;
}
function form(changes = {}) {
  const data = new FormData();
  const values = { title: 'Sukienka', description: 'Opis, którego nie wolno zgubić', pricePerDay: '50', minimumRentalDays: '3', marca: 'Mango', city: '', lat: '', lng: '', postalCode: '', gender: 'WOMAN', pregnancy: 'yes', color: 'CZARNY', material: 'BAWELNA', garmentType: 'VESTIDO', size: 'M', estado: 'USADO', metodoEnvio: 'RECOGIDA_LOCAL', ...changes };
  for (const [k, v] of Object.entries(values)) data.set(k, v);
  const declaration = load('app/lib/privateListerDeclaration.ts');
  data.set(declaration.PRIVATE_LISTER_DECLARATION_FIELD, declaration.PRIVATE_LISTER_DECLARATION_VERSION);
  const terms = load('app/lib/listingTerms.ts');
  data.set(terms.LISTING_TERMS_FIELD, terms.LISTING_TERMS_VERSION);
  for (let i = 0; i < 3; i++) data.append('photos', new File(['photo'], `photo${i}.jpg`, { type: 'image/jpeg' }));
  return data;
}
(async () => {
  const PublishForm = load('app/listing/new/PublishForm.tsx').default;
  const page = await load('app/listing/new/page.tsx').default({});
  const ListingForm = load('app/listing/new/ListingForm.tsx').default;
  const action = find(page, ListingForm).props.action;
  const declaration = load('app/lib/privateListerDeclaration.ts');
  const field = load('app/listing/PrivateListerDeclarationField.tsx').default;
  const checkbox = find(field({}), 'input');
  assert.equal(checkbox.props.type, 'checkbox');
  assert.equal(checkbox.props.name, declaration.PRIVATE_LISTER_DECLARATION_FIELD);
  assert.equal(checkbox.props.defaultChecked, undefined);
  const missingDeclaration = form({ city: 'Warszawa', lat: '52', lng: '21' });
  missingDeclaration.delete(declaration.PRIVATE_LISTER_DECLARATION_FIELD);
  assert.equal((await action(missingDeclaration)).field, declaration.PRIVATE_LISTER_DECLARATION_FIELD);
  const terms = load('app/lib/listingTerms.ts');
  const termsCheckbox = find(load('app/listing/ListingTermsField.tsx').default({}), 'input');
  assert.equal(termsCheckbox.props.type, 'checkbox');
  assert.equal(termsCheckbox.props.name, terms.LISTING_TERMS_FIELD);
  assert.equal(termsCheckbox.props.defaultChecked, undefined);
  assert.notEqual(termsCheckbox.props.name, checkbox.props.name);
  const missingTerms = form({ city: 'Warszawa', lat: '52', lng: '21' });
  missingTerms.delete(terms.LISTING_TERMS_FIELD);
  assert.equal((await action(missingTerms)).field, terms.LISTING_TERMS_FIELD);
  missingTerms.set(terms.LISTING_TERMS_FIELD, 'superseded');
  assert.equal((await action(missingTerms)).field, terms.LISTING_TERMS_FIELD);
  const location = load('app/listing/new/locationValidation.ts');
  for (const invalid of [{}, { city: 'Warszawa', lat: '', lng: '' }, { city: 'Warszawa', lat: 'NaN', lng: '21' }, { city: 'Warszawa', lat: 'Infinity', lng: '21' }, { city: 'Warszawa', lat: '91', lng: '21' }]) {
    const result = await action(form(invalid)); assert.equal(result.error, location.LOCATION_MESSAGE);
  }
  assert.equal(uploads, 0); assert.equal(created, 0);
  contact = { phone: '+48123456789', phoneVerifiedAt: null };
  const unverified = await action(form({ city: 'Warszawa', lat: '52', lng: '21' }));
  assert.equal(unverified.verifyUrl, '/account?returnTo=%2Flisting%2Fnew#telefon');
  assert.equal(uploads, 0); assert.equal(created, 0);
  contact.phoneVerifiedAt = new Date();
  const blockedText = form({city:"Warszawa",lat:"52",lng:"21",description:"qa at example dot invalid"});
  assert.equal((await action(blockedText)).field,"description");
  assert.equal(uploads,0); assert.equal(created,0);
  const data = form();
  let resets = 0, prevented = 0;
  const original = Array.from(data);
  states = [];
  const ui = PublishForm({ action, children: 'fields' });
  const element = find(ui, 'form');
  assert.equal(element.props.action, undefined, 'Validation responses must not trigger React action reset');
  const locationControl = new FieldControl();
  const dom = { data, querySelector() { return locationControl; }, reset() { resets++; } };
  element.props.onSubmit({ preventDefault() { prevented++; }, currentTarget: dom });
  element.props.onSubmit({ preventDefault() { prevented++; }, currentTarget: dom });
  assert.equal(transitions.length, 1, 'Repeated submit is blocked while pending');
  await Promise.all(transitions);
  assert.equal(states[0], location.LOCATION_MESSAGE);
  assert.equal(states[3].city, location.LOCATION_MESSAGE);
  assert.equal(locationControl.focused, true); assert.equal(locationControl.scrolled, true);
  assert.equal(locationControl.attributes["aria-describedby"], "listing-error-city");
  assert.equal(resets, 0); assert.equal(prevented, 2);
  assert.deepEqual(Array.from(data), original, 'Text, options and photo files survive validation');
  const corrected = form({ city: 'Warszawa', lat: '52.2297', lng: '21.0122', postalCode: '00-001' });
  await assert.rejects(action(corrected), e => e.digest === 'NEXT_REDIRECT;/listing?ok=1');
  assert.equal(created, 1); assert.equal(uploads, 3); assert.equal(saved.city, 'Warszawa');
  assert.equal(saved.privateListerDeclaredById, 'owner');
  assert.equal(saved.privateListerDeclarationVersion, declaration.PRIVATE_LISTER_DECLARATION_VERSION);
  assert.ok(Number.isFinite(+saved.privateListerDeclaredAt));
  assert.equal(saved.listingTermsAcceptedById, 'owner');
  assert.equal(saved.listingTermsAcceptedVersion, terms.LISTING_TERMS_VERSION);
  assert.ok(Number.isFinite(+saved.listingTermsAcceptedAt));
  const error = await action(form({ city: 'Warszawa', lat: '52', lng: '21', pricePerDay: '-1' }));
  assert.match(error.error, /Cena za dzień/); assert.equal(created, 1);
  for (const value of ['0','1','2','2.5','','2147483648']) { const result = await action(form({ minimumRentalDays: value })); assert.equal(result.field,'minimumRentalDays'); assert.equal(created,1); }
  for (const value of ['3','7','10']) { await assert.rejects(action(form({ minimumRentalDays:value,city:'Warszawa',lat:'52',lng:'21' })),e=>e.digest==='NEXT_REDIRECT;/listing?ok=1'); assert.equal(saved.minimumRentalDays,Number(value)); }
  for (const [selection, field] of [[{garmentType:'OTRO'},'otherGarmentType'],[{garmentType:'ACCESORIO',accessoryType:'INNE'},'otherAccessoryType'],[{category:'SPORT',itemType:'Inne',sport:'INNY'},'otherSport']]) {
    for (const value of ['', '   ', 'x'.repeat(121)]) {
      const beforeCreated=created, beforeUploads=uploads;
      const data=form({city:'Warszawa',lat:'52',lng:'21',...selection,[field]:value});
      const before=Array.from(data);const result=await action(data);
      assert.equal(result.field,field);assert.equal(created,beforeCreated);assert.equal(uploads,beforeUploads);assert.deepEqual(Array.from(data),before);
    }
    await assert.rejects(action(form({city:'Warszawa',lat:'52',lng:'21',...selection,[field]:'  Własny rodzaj  '})),e=>e.digest==='NEXT_REDIRECT;/listing?ok=1');
    assert.equal(saved[field],'Własny rodzaj');
  }
  await assert.rejects(action(form({city:'Warszawa',lat:'52',lng:'21',otherGarmentType:'ignored',otherAccessoryType:'ignored',otherSport:'ignored'})),e=>e.digest==='NEXT_REDIRECT;/listing?ok=1');
  for(const field of ['otherGarmentType','otherAccessoryType','otherSport'])assert.equal(saved[field],null);
  const edit = load('app/listing/[id]/edit/actions.ts').updatePublishedListing;
  const editPage = load('app/listing/[id]/edit/page.tsx').default;
  const pageParams = { params: Promise.resolve({ id: 'published' }) };
  const editForm = (changes = {}, keep = ['a', 'b', 'c'], upload = []) => {
    const data = form({ city: 'Kraków', lat: '50', lng: '20', pricePerDay: '75', minimumRentalDays: '5', ...changes });
    data.delete('photos');
    for (const file of upload) data.append('photos', file);
    for (const id of ['a', 'b', 'c']) data.append('existingPhoto', id);
    for (const id of keep) data.append('keepPhoto', id);
    return data;
  };
  sessionUser = null;
  await assert.rejects(() => edit('published', editForm()), /callbackUrl/);
  await assert.rejects(() => editPage(pageParams), /callbackUrl/);
  sessionUser = 'other';
  await assert.rejects(() => edit('published', editForm()), /not found/);
  await assert.rejects(() => editPage(pageParams), /not found/);
  sessionUser = 'owner';
  published.isDraft = true;
  await assert.rejects(() => edit('published', editForm()), /not found/);
  await assert.rejects(() => editPage(pageParams), /not found/);
  published.isDraft = false;
  const initial = find(await editPage(pageParams), ListingForm).props.initial;
  assert.equal(initial.pricePerDay, 50);
  assert.equal(initial.available, false);
  const beforeUploads = uploads;
  for (const [changes, field] of [[{ pricePerDay: '1.5' }, 'pricePerDay'], [{ minimumRentalDays: '2' }, 'minimumRentalDays'], [{ lat: '999' }, 'city'], [{ color: 'unknown' }, 'color']]) {
    assert.equal((await edit('published', editForm(changes))).field, field);
  }
  assert.equal((await edit('published', editForm({}, ['a','b']))).field, 'photos');
  assert.equal((await edit('published', editForm({}, ['a','b','foreign']))).field, 'photos');
  assert.equal((await edit('published', editForm({}, ['a','b'], [new File(['x'], 'x.txt', { type: 'text/plain' })]))).field, 'photos');
  assert.equal(uploads, beforeUploads);
  assert.equal(edited, undefined);
  const bookingsBefore = structuredClone(reserved);
  const image = new File(['photo'], 'edit.jpg', { type: 'image/jpeg' });
  const update = editForm({ description: 'Nowy opis', title: 'Injected', fianza: '999', metodoEnvio: 'ENVIO_CORREOS', color: 'BIALY', marca: 'Nowa' }, ['a','c'], [image]);
  update.set('available','true');
  await assert.rejects(() => edit('published', update), /edited=1/);
  assert.equal(uploads, beforeUploads + 1);
  assert.deepEqual(published.images.map(p => [p.id,p.order]), [['a',0],['c',2],['new-0',3]]);
  assert.equal(published.available, false);
  assert.equal(published.title, 'Sukienka');
  assert.equal(published.fianza, 10);
  assert.equal(published.metodoEnvio, 'RECOGIDA_LOCAL');
  assert.equal(published.description, 'Nowy opis');
  assert.equal(published.pricePerDay, 75);
  assert.equal(published.minimumRentalDays, 5);
  assert.equal(published.city, 'Kraków');
  assert.equal(published.color, 'BIALY');
  assert.equal(published.marca, 'Nowa');
  assert.deepEqual(reserved, [bookingsBefore[0], { ...bookingsBefore[1], pricePerDayCents: 5000 }, bookingsBefore[2]]);
  assert.deepEqual(invalidated, ['/listing', '/listing/published', '/listing/published/edit']);
  assert.equal((await edit('published', update)).field, 'photos', 'A stale form cannot overwrite the current photos');
  published.available = true;
  const noPhotoChanges = editForm({ description: 'Kolejny opis' }, []);
  noPhotoChanges.delete('existingPhoto');
  for (const { id } of published.images) {
    noPhotoChanges.append('existingPhoto', id);
    noPhotoChanges.append('keepPhoto', id);
  }
  await assert.rejects(() => edit('published', noPhotoChanges), /edited=1/);
  assert.equal(published.available, true);
  assert.equal(published.description, 'Kolejny opis');
  assert.equal(uploads, beforeUploads + 1);
  console.log('PASS PUB-13: owner permissions, shared validation, photo changes, persistence, existing terms and revalidation.');
  console.log('PASS: invalid/missing coordinates, in-place errors, preserved listing fields and photos, duplicate-submit lock, corrected location publication and other validation errors. No real uploads, emails or database writes.');
})().catch(e => { console.error(e); process.exitCode = 1; });
