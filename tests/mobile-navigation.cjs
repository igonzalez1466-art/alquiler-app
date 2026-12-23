const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),ts=require('typescript'),assert=require('node:assert/strict');
const{test}=require('node:test');
const root=path.resolve(__dirname,'..');
function render(pathname,props) {
  const jsx=(type,props)=>({type,props});
  const refs=[];const exports={};
  const source=ts.transpileModule(fs.readFileSync(path.join(root,'app/components/MobileNavigation.tsx'),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText;
  vm.runInNewContext(source,{exports,require:id=>{
    if(id==='react/jsx-runtime')return{jsx,jsxs:jsx};
    if(id==='react')return{useRef:()=>{const r={current:null};refs.push(r);return r;},useEffect:()=>{}};
    if(id==='next/navigation')return{usePathname:()=>pathname};
    if(id==='next/link')return{default:'Link'};
    if(id==='./ChatBell')return{ChatUnreadBadge:'Badge'};
    throw Error('Unexpected import: '+id);
  }});
  const nodes=n=>Array.isArray(n)?n.flatMap(nodes):n&&typeof n==='object'?[n,...nodes(n.props?.children)]:[];
  const tree=nodes(exports.default(props));
  return {tree,refs,nav:nodes(tree.find(n=>n.type==='nav')),dialog:nodes(tree.find(n=>n.type==='dialog'))};
}
const base={isLoggedIn:true,szukamEnabled:true,unread:3,bookingCount:2};
test('mobile navigation has six controls, correct links, active route and real unread badge',()=>{
  const result=render('/chat/example',base);
  const links=result.nav.filter(n=>n.type==='Link');
  assert.deepEqual(links.map(n=>n.props.href),['/','/listing','/bookings','/chat','/account']);
  assert.equal(result.nav.filter(n=>n.type==='button').length,1);
  assert.equal(links.find(n=>n.props.href==='/chat').props['aria-current'],'page');
  assert.equal(result.nav.find(n=>n.type==='Badge').props.total,3);
  assert.equal(links.find(n=>n.props.href==='/chat').props['aria-label'],'Chat, 3 nieprzeczytanych wiadomości');
  for(const [route,href] of [['/','/'],['/listing/item','/listing'],['/szukam','/listing'],['/bookings','/bookings'],['/bookings/id','/bookings'],['/account','/account']]){
    assert.equal(render(route,base).nav.find(n=>n.props?.['aria-current']==='page').props.href,href);
  }
  assert.equal(render('/listing/new',base).nav.find(n=>n.type==='button').props['aria-current'],'page');
});
test('Dodaj opens a native modal; choices respect authentication and feature flag',()=>{
  const result=render('/',base);
  let opened=0,closed=0;
  result.refs[0].current={showModal:()=>opened++,close:()=>closed++};
  result.nav.find(n=>n.type==='button').props.onClick();assert.equal(opened,1);
  const links=result.dialog.filter(n=>n.type==='Link');
  assert.deepEqual(links.map(n=>n.props.href),['/listing/new','/szukam?new=1#szukam-new']);
  links[0].props.onClick();assert.equal(closed,1);
  assert.equal(render('/',{...base,szukamEnabled:false}).dialog.filter(n=>n.type==='Link').length,1);
  const guest=render('/',{isLoggedIn:false,szukamEnabled:true,unread:0,bookingCount:2});
  assert.equal(guest.nav.filter(n=>n.type==='Badge').length,0);
  assert.equal(guest.nav.filter(n=>n.type==='Link').at(-2).props.href,'/login?callbackUrl=%2Fchat');
  assert.equal(guest.dialog.filter(n=>n.type==='Link')[1].props.href,'/login?callbackUrl=%2Fszukam%3Fnew%3D1%23szukam-new');
});
test('booking actions have an independent badge and login redirect',()=>{
  const badge=nav=>nav.find(n=>n.props?.className==='mobile-booking-badge');
  assert.equal(badge(render('/bookings/id',base).nav).props.children,2);
  assert.equal(badge(render('/',{...base,bookingCount:0}).nav),undefined);
  assert.equal(badge(render('/',{...base,bookingCount:100}).nav).props.children,'99+');
  const guest=render('/',{...base,isLoggedIn:false});
  assert.equal(badge(guest.nav),undefined);
  assert.equal(guest.nav.filter(n=>n.type==='Link')[2].props.href,'/login?callbackUrl=%2Fbookings');
});
