const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript'),assert=require('node:assert/strict');
const {test}=require('node:test');
const sharp=require('sharp');
const root=path.resolve(__dirname,'..');
function load(file,imports={}){
  const exports={};
  const source=ts.transpileModule(fs.readFileSync(path.join(root,file),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText;
  vm.runInNewContext(source,{exports,Buffer,URL,File,require:id=>id in imports?imports[id]:require(id)});
  return exports;
}
test('profile initials and photos never expose email or third-party avatars',()=>{
  const {profileInitials,profilePhotoUrl}=load('app/lib/profileAvatar.ts');
  assert.equal(profileInitials(' Anna Kowalska '),'AK');
  assert.equal(profileInitials(null),'?');
  assert.equal(profilePhotoUrl('https://lh3.googleusercontent.com/person'),null);
  assert.equal(profilePhotoUrl('https://evil.public.blob.vercel-storage.com.evil.example/profiles/abc.webp'),null);
  assert.equal(profilePhotoUrl('https://test.public.blob.vercel-storage.com/profiles/abc.webp'),'https://test.public.blob.vercel-storage.com/profiles/abc.webp');
});
test('public verification requires real identity plus verified phone and email; listings reject hidden states',()=>{
  const {publicProfileVerification,publicProfileListings,completedProfileRentals}=load('app/lib/publicProfile.ts',{
    '@/app/lib/identityVerification':{publicIdentityVerified:u=>u.identityStatus==='verified'&&u.identityLivemode===true&&!!u.identityVerifiedAt},
    '@/app/lib/phoneVerification':{verifiedPhone:u=>u.phoneVerifiedAt&&u.phone?.startsWith('+48')?u.phone:null}
  });
  const now=new Date(),u={identityStatus:'verified',identityLivemode:true,identityVerifiedAt:now,phone:'+48123456789',phoneVerifiedAt:now,emailVerified:now};
  assert.equal(publicProfileVerification(u).verified,true);
  assert.equal(publicProfileVerification({...u,identityLivemode:false}).verified,false);
  assert.equal(publicProfileVerification({...u,phoneVerifiedAt:null}).verified,false);
  assert.equal(publicProfileVerification({...u,emailVerified:null}).verified,false);
  assert.deepEqual(JSON.parse(JSON.stringify(publicProfileListings('owner'))),{userId:'owner',available:true,isDraft:false,moderationBlockedAt:null,user:{marketplaceSuspendedAt:null}});
  assert.equal(completedProfileRentals(now).paymentStatus,'PAID');
  assert.equal(completedProfileRentals(now).settlementCompletedAt.not,null);
});
test('profile photo accepts raster images, resizes and strips metadata, rejects invalid and SVG files',async()=>{
  const {encodeProfilePhoto}=load('app/lib/profilePhoto.ts');
  const bytes=await sharp({create:{width:800,height:400,channels:3,background:'#7c3aed'}}).jpeg().withMetadata().toBuffer();
  const encoded=await encodeProfilePhoto(new File([bytes],'test.jpg',{type:'image/jpeg'}));
  const meta=await sharp(encoded).metadata();
  assert.equal(meta.format,'webp');assert.equal(meta.width,512);assert.equal(meta.height,512);assert.equal(meta.exif,undefined);
  await assert.rejects(encodeProfilePhoto(new File(['<svg/>'],'test.svg',{type:'image/svg+xml'})));
  await assert.rejects(encodeProfilePhoto(new File(['bad'],'test.png',{type:'image/png'})));
});
test('only the session owner can update or remove their profile photo',async()=>{
  const original='https://test.public.blob.vercel-storage.com/profiles/abc.webp';
  const next='https://test.public.blob.vercel-storage.com/profiles/def.webp';
  let session=null,photo=original,suspended=false,writes=0,uploads=0;const removed=[];
  const {updateProfilePhoto}=load('app/account/profilePhotoActions.ts',{
    'next/cache':{revalidatePath:()=>{}},'@vercel/blob':{put:async()=>{uploads++;return {url:next}},del:async url=>removed.push(url)},
    '@/app/lib/auth':{getSession:async()=>session},'@/app/lib/prisma':{prisma:{user:{findUnique:async({where})=>{assert.equal(where.id,'owner');return {image:photo,marketplaceSuspendedAt:suspended?new Date():null}},updateMany:async x=>{assert.equal(x.where.id,'owner');assert.equal(x.where.image,photo);writes++;photo=x.data.image;return {count:1}}}}},
    '@/app/lib/profileAvatar':load('app/lib/profileAvatar.ts'),'@/app/lib/profilePhoto':{encodeProfilePhoto:async()=>Buffer.from('image')}
  });
  const form=new FormData();form.set('photo',new File(['test'],'test.jpg',{type:'image/jpeg'}));form.set('userId','other');
  assert((await updateProfilePhoto({},form)).error);assert.equal(writes,0);assert.equal(uploads,0);
  session={user:{id:'owner'}};suspended=true;assert((await updateProfilePhoto({},form)).error);assert.equal(uploads,0);
  suspended=false;assert((await updateProfilePhoto({},form)).success);assert.equal(photo,next);assert.deepEqual(removed,[original]);
  form.set('intent','remove');assert((await updateProfilePhoto({},form)).success);assert.equal(photo,null);assert.deepEqual(removed,[original,next]);assert.equal(writes,2);
});
