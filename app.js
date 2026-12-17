// 가계부 웹앱. 화면은 prototype/index.html, 데이터 구조는 안드로이드 앱(CloudRepository.kt)과 같다.
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import { getAuth, onAuthStateChanged, signInWithPopup, GoogleAuthProvider, signOut } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';
import {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager,
  collection, doc, getDoc, getDocs, setDoc, updateDoc, deleteDoc, onSnapshot, query, where,
  writeBatch, serverTimestamp, deleteField,
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
import { firebaseConfig } from './config.js';

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const fs = initializeFirestore(app, { localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }) });

const BOOKS=[['LIVING','생활비'],['ALLOWANCE','용돈']];
const BL=Object.fromEntries(BOOKS);
const DEFAULT=["식비","외식/배달","카페/간식","주거/관리비","공과금","통신비","교통","생활용품","쇼핑","의류/패션","미용","의료","보험","경조사","문화/여가","여행","구독","양가","용돈","기타"];
const CATS_VERSION=7;
const CI={
 '식비':['#3182f6','rice_bowl'],
 '외식/배달':['#ff7a59','restaurant'],
 '카페/간식':['#b5835a','local_cafe'],
 '주거/관리비':['#5b6cf0','apartment'],
 '공과금':['#0ea5e9','bolt'],
 '통신비':['#475569','smartphone'],
 '교통':['#3fc1b0','directions_car'],
 '생활용품':['#ffb331','home'],
 '쇼핑':['#f04452','shopping_bag'],
 '의류/패션':['#6366f1','checkroom'],
 '미용':['#ec4899','content_cut'],
 '의료':['#22b573','medical_services'],
 '보험':['#0f766e','verified_user'],
 '경조사':['#e36ba3','redeem'],
 '문화/여가':['#8b5cf6','movie'],
 '여행':['#06b6d4','flight'],
 '구독':['#d946ef','subscriptions'],
 '양가':['#a16207','family_restroom'],
 '용돈':['#ff8a3d','savings'],
 '기타':['#8b95a1','more_horiz'],
};
// 용돈 장부 기록(카테고리 없음)과 통계의 "내 용돈" 줄
const ALLOW='__allowance',ALLOW_LABEL='내 용돈';
const COLORS=['#23409a','#e2553f','#2f8f83','#c48a12','#7b4fb8','#3a7bd5','#c2477a','#6a7a2c','#8a8f9c','#1f6f9e','#b0613a','#5b5fc7'];
const AV=['#3182f6','#f04452','#22b573','#8b5cf6','#ffb331'];
const pad=n=>String(n).padStart(2,'0');
const iso=d=>d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate());
const won=n=>n.toLocaleString('ko-KR')+'원';
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const WD=['일','월','화','수','목','금','토'];
const dayLabel=s=>{const [y,m,d]=s.split('-').map(Number);return m+'월 '+d+'일 ('+WD[new Date(y,m-1,d).getDay()]+')'};
// 앱은 날짜를 epochDay(1970-01-01 부터 일 수)로 저장
const toEpoch=s=>{const [y,m,d]=s.split('-').map(Number);return Math.round(Date.UTC(y,m-1,d)/86400000)};
const fromEpoch=n=>{const d=new Date(n*86400000);return d.getUTCFullYear()+'-'+pad(d.getUTCMonth()+1)+'-'+pad(d.getUTCDate())};
const mkCode=()=>Array.from({length:6},()=>'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[Math.floor(Math.random()*32)]).join('');

// ---------- 상태 ----------
// db.ex: {id, book, amount, cat, date, memo, by, byUid, createdAt}
let db={cats:[],shared:[],priv:[],get ex(){return this.shared.concat(this.priv)},share:{code:'',members:[]},allow:null,rec:{LIVING:[],ALLOWANCE:[]}};
let ME=null; // {uid,name,hid}
let unsub=[];

let SET={book:'',view:'cal'};try{SET={...SET,...JSON.parse(localStorage.getItem('gagyebu-settings')||'{}')}}catch(e){}
const saveSet=()=>{try{localStorage.setItem('gagyebu-settings',JSON.stringify(SET))}catch(e){}};
const now=new Date();
let VIEW=SET.view,PREV='list';
const st={sel:iso(now),tab:'list',y:now.getFullYear(),m:now.getMonth()+1,book:SET.book||null};
const $=id=>document.getElementById(id);
const sortedCats=()=>db.cats.slice().sort((a,b)=>a.sort-b.sort||a.name.localeCompare(b.name));
const catName=id=>id===ALLOW?ALLOW_LABEL:(db.cats.find(c=>c.id===id)||{name:'삭제된 카테고리'}).name;
const catColor=id=>{if(id===ALLOW)return CI['용돈'][0];const c=db.cats.find(x=>x.id===id);if(c&&CI[c.name])return CI[c.name][0];const i=sortedCats().findIndex(c=>c.id===id);return COLORS[(i<0?0:i)%COLORS.length]};
const ci=(id,cls='')=>{const c=db.cats.find(x=>x.id===id),m=id===ALLOW?CI['용돈']:c&&CI[c.name];return `<i class="ci ${cls}" aria-hidden="true" style="background:${catColor(id)}">${m?`<span class="ms">${m[1]}</span>`:esc((c?c.name:'?').slice(0,1))}</i>`};
const monthEx=()=>{const p=st.y+'-'+pad(st.m)+'-';return db.ex.filter(e=>e.date.startsWith(p)&&(!st.book||e.book===st.book)).sort((a,b)=>b.date.localeCompare(a.date)||b.createdAt-a.createdAt)};

// ---------- Firestore (안드로이드 앱과 같은 구조) ----------
const H=hid=>doc(fs,'households',hid);
const U=uid=>doc(fs,'users',uid);
const expCol=(book)=>book==='LIVING'?collection(fs,'households',ME.hid,'expenses'):collection(fs,'users',ME.uid,'expenses');
const toEx=d=>{const x=d.data();if(!x.book||x.amount==null||x.epochDay==null)return null;
  return {id:d.id,book:x.book,amount:x.amount,cat:x.book==='ALLOWANCE'?'':(x.categoryId||''),date:fromEpoch(x.epochDay),memo:x.memo||'',by:x.createdByName||'',byUid:x.createdBy||'',createdAt:x.createdAt||0}};
const toDoc=e=>({book:e.book,amount:e.amount,categoryId:e.cat,epochDay:toEpoch(e.date),memo:e.memo,createdBy:e.byUid,createdByName:e.by,createdAt:e.createdAt});

// 기존 가계부 카테고리를 새 기본 목록에 맞춘다 (한 번만). 없는 기본 카테고리를 넣고 순서를 기본 → 직접 만든 것 → 기타 로
async function upgradeCategories(hid){
  const h=await getDoc(H(hid));
  if((h.data()?.catsVersion||1)>=CATS_VERSION)return;
  const cats=(await getDocs(collection(fs,'households',hid,'categories'))).docs;
  const byName=new Map(cats.map(d=>[d.data().name||'',d]));
  const b=writeBatch(fs),order=[];
  const ensure=n=>{const d=byName.get(n);if(d)return d.ref;const r=doc(collection(fs,'households',hid,'categories'));b.set(r,{name:n,sortOrder:0});return r};
  DEFAULT.filter(n=>n!=='기타').forEach(n=>order.push(ensure(n)));
  cats.filter(d=>!DEFAULT.includes(d.data().name||'')).sort((x,y)=>(x.data().sortOrder||0)-(y.data().sortOrder||0)).forEach(d=>order.push(d.ref));
  order.push(ensure('기타'));
  order.forEach((r,i)=>b.set(r,{sortOrder:i},{merge:true}));
  b.update(H(hid),{catsVersion:CATS_VERSION});
  await b.commit();
}

async function ensureHousehold(user,name){
  const u=await getDoc(U(user.uid));
  const hid=u.exists()?u.data().householdId:null;
  if(hid){const m=await getDoc(doc(fs,'households',hid,'members',user.uid));if(m.exists())return hid}
  const ref=doc(collection(fs,'households'));
  const code=mkCode();
  await setDoc(ref,{owner:user.uid,inviteCode:code,createdAt:serverTimestamp(),catsVersion:1});
  await setDoc(doc(ref,'members',user.uid),{name,code});
  await setDoc(doc(fs,'invites',code),{householdId:ref.id});
  const b=writeBatch(fs);
  DEFAULT.forEach((n,i)=>b.set(doc(collection(ref,'categories')),{name:n,sortOrder:i}));
  await b.commit();
  await setDoc(U(user.uid),{householdId:ref.id,name});
  return ref.id;
}

function listen(){
  unsub.forEach(f=>f());unsub=[];
  const hid=ME.hid;
  unsub.push(onSnapshot(H(hid),s=>{db.share.code=s.data()?.inviteCode||'';db.rec.LIVING=parseRec(s.data(),'LIVING');fillDue();render()}));
  unsub.push(onSnapshot(collection(fs,'households',hid,'members'),s=>{db.share.members=s.docs.map(d=>({uid:d.id,name:d.data().name||''}));render()}));
  unsub.push(onSnapshot(collection(fs,'households',hid,'categories'),s=>{db.cats=s.docs.map(d=>({id:d.id,name:d.data().name,sort:d.data().sortOrder||0})).filter(c=>c.name);render()}));
  unsub.push(onSnapshot(collection(fs,'households',hid,'expenses'),s=>{db.shared=s.docs.map(toEx).filter(Boolean);render()}));
  unsub.push(onSnapshot(U(ME.uid),s=>{const x=s.data()||{};db.rec.ALLOWANCE=parseRec(x,'ALLOWANCE');fillDue();db.allow=x.allowanceStart?{start:x.allowanceStart,startBal:x.allowanceStartBalance||0,changes:(x.allowanceChanges||[]).filter(c=>c&&c.from&&c.amount!=null).map(c=>({from:c.from,amount:c.amount}))}:null;render()}));
  unsub.push(onSnapshot(collection(fs,'users',ME.uid,'expenses'),s=>{db.priv=s.docs.map(toEx).filter(Boolean);render()}));
}

async function joinHousehold(code){
  const inv=await getDoc(doc(fs,'invites',code));
  const newHid=inv.exists()?inv.data().householdId:null;
  if(!newHid)throw new Error('notfound');
  const oldHid=ME.hid;if(newHid===oldHid)return;
  await setDoc(doc(fs,'households',newHid,'members',ME.uid),{name:ME.name,code});
  const oldCats=Object.fromEntries((await getDocs(collection(fs,'households',oldHid,'categories'))).docs.map(d=>[d.id,d.data().name||'']));
  const newDocs=(await getDocs(collection(fs,'households',newHid,'categories'))).docs;
  const byName=new Map(newDocs.map(d=>[d.data().name||'',d.id]));
  let next=Math.max(0,...newDocs.map(d=>d.data().sortOrder||0))+1;
  const b=writeBatch(fs);
  const mapCat=oid=>{const n=oldCats[oid]||'기타';if(!byName.has(n)){const r=doc(collection(fs,'households',newHid,'categories'));b.set(r,{name:n,sortOrder:next++});byName.set(n,r.id)}return byName.get(n)};
  const mine=(await getDocs(query(collection(fs,'households',oldHid,'expenses'),where('createdBy','==',ME.uid)))).docs;
  mine.forEach(d=>{const e=toEx(d);if(!e)return;b.set(doc(fs,'households',newHid,'expenses',d.id),toDoc({...e,cat:mapCat(e.cat)}));b.delete(d.ref)});
  // 용돈은 카테고리가 없어서 옮길 것 없음
  await b.commit();
  try{await deleteDoc(doc(fs,'households',oldHid,'members',ME.uid))}catch(e){}
  await setDoc(U(ME.uid),{householdId:newHid,name:ME.name},{merge:true});
  try{await upgradeCategories(newHid)}catch(e){}
  ME.hid=newHid;try{localStorage.setItem('gagyebu-session',JSON.stringify(ME))}catch(e){}listen();
}

function saveExpense(old,e){
  if(old&&old.book!==e.book)deleteDoc(doc(expCol(old.book),old.id));
  const ref=e.id?doc(expCol(e.book),e.id):doc(expCol(e.book));
  setDoc(ref,toDoc(e));
}

// ---------- 고정 지출: 매달 day 일에 자동으로 넣는다 (없는 날이면 그 달 마지막 날) ----------
// 생활비는 households/{hid}, 용돈은 users/{uid} 문서의 recurring 맵. 넣는 지출 id 는 rec_{id}_{YYYY-MM} (두 기기에서 넣어도 한 건)
const recOwner=book=>book==='LIVING'?H(ME.hid):U(ME.uid);
const parseRec=(data,book)=>Object.entries((data&&data.recurring)||{}).filter(([,m])=>m&&m.amount!=null&&m.day&&m.lastMonth)
  .map(([id,m])=>({id,book,amount:m.amount,cat:m.categoryId||'',day:m.day,memo:m.memo||'',lastMonth:m.lastMonth,byUid:m.createdBy||'',by:m.createdByName||''}));
const allRec=()=>db.rec.LIVING.concat(db.rec.ALLOWANCE);
const nextYm=ym=>{let [y,m]=ym.split('-').map(Number);m++;if(m>12){m=1;y++}return ymOf(y,m)};
const recDate=(r,ym)=>{const [y,m]=ym.split('-').map(Number);return ym+'-'+pad(Math.min(r.day,new Date(y,m,0).getDate()))};
const recExpId=(r,ym)=>'rec_'+r.id+'_'+ym;
function dueMonths(r){const t=iso(new Date()),out=[];let ym=nextYm(r.lastMonth);while(recDate(r,ym)<=t&&out.length<24){out.push(ym);ym=nextYm(ym)}return out}
const filling=new Set();
function fillDue(){
  if(!ME)return;
  for(const r of allRec()){
    const ms=dueMonths(r);if(!ms.length||filling.has(r.id+ms[ms.length-1]))continue;
    filling.add(r.id+ms[ms.length-1]);
    const b=writeBatch(fs);
    ms.forEach(ym=>b.set(doc(expCol(r.book),recExpId(r,ym)),toDoc({book:r.book,amount:r.amount,cat:r.cat,date:recDate(r,ym),memo:r.memo,byUid:r.byUid,by:r.by,createdAt:Date.now()})));
    b.set(recOwner(r.book),{recurring:{[r.id]:{lastMonth:ms[ms.length-1]}}},{merge:true});
    b.commit().catch(()=>{});
  }
}
function saveRec(r){
  return setDoc(recOwner(r.book),{recurring:{[r.id]:{amount:r.amount,categoryId:r.cat,day:r.day,memo:r.memo,lastMonth:r.lastMonth,createdBy:r.byUid,createdByName:r.by}}},{merge:true});
}
// 이번 달 그날이 아직 안 지났으면(오늘 포함) 이번 달부터, 지났으면 다음 달부터
function addRec(book,amount,cat,memo,day){
  const t=new Date(),tm=ymOf(t.getFullYear(),t.getMonth()+1),prev=ymOf(t.getMonth()?t.getFullYear():t.getFullYear()-1,t.getMonth()||12);
  const r={id:crypto.randomUUID().replace(/-/g,'').slice(0,12),book,amount,cat,day,memo,byUid:ME.uid,by:ME.name};
  r.lastMonth=recDate(r,tm)>=iso(t)?prev:tm;
  return saveRec(r);
}
const recTitle=r=>r.book==='ALLOWANCE'?(r.memo||'용돈'):catName(r.cat)+(r.memo?' · '+r.memo:'');
function recCard(){
  const l=allRec().sort((a,b)=>a.day-b.day||a.book.localeCompare(b.book));
  const add='<button class="wide" id="addrec">고정 지출 추가</button><div style="height:12px"></div>';
  if(!l.length)return `<div class="card"><p class="recnone">월세, 통신비처럼 매달 나가는 돈을 넣어 두면<br>그날 자동으로 기록돼요.</p>${add}</div>`;
  return '<div class="card">'+l.map(r=>`<button class="row" data-rcr="${r.book}:${r.id}">${ci(r.book==='ALLOWANCE'?ALLOW:r.cat)}<span class="t"><div>${esc(recTitle(r))}</div><small>매달 ${r.day}일 · ${BL[r.book]}</small></span><span class="a">${won(r.amount)}</span></button>`).join('')+add+'</div>';
}
function recEdit(key){
  const [book,id]=key.split(':'),r=db.rec[book].find(x=>x.id===id);if(!r)return;
  dialog(esc(recTitle(r)),`<div class="field"><label for="ra">금액</label><div class="amt"><input id="ra" inputmode="numeric" value="${r.amount.toLocaleString('ko-KR')}"><span>원</span></div></div>
    <div class="field" style="margin-top:8px"><label for="rd">매달 며칠</label><div class="amt"><input id="rd" inputmode="numeric" maxlength="2" value="${r.day}"><span>일</span></div></div>
    <p class="note" style="margin-top:10px">바꾼 내용은 다음에 들어갈 때부터 적용돼요. 31일처럼 없는 날은 그 달 마지막 날에 넣어요.</p>
    <button type="button" class="ghost danger" id="recstop" style="padding-left:0">이 고정 지출 그만하기</button>`,'저장',()=>{
      const a=Number($('ra').value.replace(/\D/g,''))||0,d=Number($('rd').value.replace(/\D/g,''))||0;
      if(!(a>0&&d>=1&&d<=31))return false;
      saveRec({...r,amount:a,day:d});
    });
  $('ra').addEventListener('input',e=>{const d=e.target.value.replace(/\D/g,'').replace(/^0+/,'').slice(0,10);e.target.value=d?Number(d).toLocaleString('ko-KR'):''});
  $('rd').addEventListener('input',e=>{e.target.value=e.target.value.replace(/\D/g,'').slice(0,2)});
  $('recstop').addEventListener('click',()=>dialog('이 고정 지출을 그만할까요?','<p>앞으로 자동으로 넣지 않아요. 이미 들어간 기록은 그대로 남아요.</p>','그만하기',()=>{updateDoc(recOwner(r.book),{['recurring.'+r.id]:deleteField()})},true));
}

// ---------- 내 용돈 (나만 보임): 매달 받는 금액이 쌓이고 용돈 지출을 뺀다 ----------
const ymOf=(y,m)=>y+'-'+pad(m);
const thisYm=()=>ymOf(now.getFullYear(),now.getMonth()+1);
const allowAt=(p,ym)=>{let r=null;for(const c of p.changes)if(c.from<=ym&&(!r||c.from>r.from))r=c;return r?r.amount:0};
function allowSummary(){
  const p=db.allow;if(!p)return null;
  const m=ymOf(st.y,st.m);if(m<p.start)return null;
  let rec=p.startBal,[y,mm]=p.start.split('-').map(Number);
  while(ymOf(y,mm)<=m){rec+=allowAt(p,ymOf(y,mm));mm++;if(mm>12){mm=1;y++}}
  const al=db.priv.filter(e=>e.book==='ALLOWANCE'),end=m+'-99';
  const spentAll=al.filter(e=>e.date>=p.start+'-01'&&e.date<=end).reduce((a,e)=>a+e.amount,0);
  const spentM=al.filter(e=>e.date.startsWith(m+'-')).reduce((a,e)=>a+e.amount,0);
  return {received:allowAt(p,m),spent:spentM,bal:rec-spentAll};
}
function allowCard(){
  const s=allowSummary();
  if(!s)return `<div class="card allow"><p class="none">설정에서 매달 받는 용돈을 넣으면<br>남은 용돈이 보여요.</p><button class="ghost go" data-goset>용돈 설정하기</button></div>`;
  return `<div class="card allow"><p>남은 용돈</p><h2${s.bal<0?' class="neg"':''}>${s.bal<0?'-':''}${won(Math.abs(s.bal))}</h2>
    <div class="ar"><span>${st.m}월에 받은 용돈</span><b>+${won(s.received)}</b></div><div class="ar"><span>${st.m}월에 쓴 돈</span><b>-${won(s.spent)}</b></div></div>`;
}
function saveAllowance(monthly,startBal){
  const old=db.allow,tm=thisYm(),start=old?old.start:tm;
  let ch=(old?old.changes:[]).filter(c=>c.from!==tm);
  if(!old||allowAt(old,tm)!==monthly)ch.push({from:tm,amount:monthly});
  else{const k=old.changes.find(c=>c.from===tm);if(k)ch.push(k)}
  ch.sort((a,b)=>a.from.localeCompare(b.from));
  return setDoc(U(ME.uid),{allowanceStart:start,allowanceStartBalance:startBal,allowanceChanges:ch},{merge:true});
}

// ---------- 화면 (프로토타입과 같음) ----------
function render(){
  if(!ME)return;
  $('title').textContent=st.tab==='cats'?'카테고리 관리':st.tab==='set'?'설정':'가계부';
  $('top').hidden=st.tab==='cats'||st.tab==='set';
  $('fab').hidden=st.tab==='cats'||st.tab==='set';
  $('back').hidden=st.tab!=='set';$('gear').hidden=st.tab==='set';
  $('mlabel').textContent=st.y+'년 '+st.m+'월';
  $('books').innerHTML=[[null,'전체'],...BOOKS].map(([k,l])=>`<button data-book="${k||''}" aria-pressed="${st.book===k}">${l}</button>`).join('');
  document.querySelectorAll('#nav button').forEach(b=>b.dataset.tab===st.tab?b.setAttribute('aria-current','page'):b.removeAttribute('aria-current'));
  // 입력 중인 칸이 있으면 다시 그리지 않음
  const a=document.activeElement;if(a&&$('main').contains(a)&&a.tagName==='INPUT')return;
  $('main').innerHTML=st.tab==='list'?listView():st.tab==='stats'?statsView():st.tab==='set'?setView():catsView();
}
function setView(){
  const o=(grp,val,label,sub,cur)=>`<button class="opt" role="radio" data-set="${grp}" data-val="${val}" aria-checked="${cur===val}"><i class="radio"></i><span>${label}${sub?`<small>${sub}</small>`:''}</span></button>`;
  const mem=db.share.members.slice().sort((a,b)=>(a.uid===ME.uid?0:1)-(b.uid===ME.uid?0:1));
  const share=`<div class="sec">생활비 같이 쓰기</div><div class="card">
    <div class="kv"><span>초대 코드</span><b>${esc(db.share.code||'······')}</b><button class="ghost" id="copy">복사</button></div>
    <div style="padding:10px 0 4px;font-size:14px;color:var(--mute)">멤버</div>
    ${mem.map((m,i)=>`<div class="mem"><i class="av" style="background:${AV[i%AV.length]}">${esc(m.name.slice(0,1))}</i><span>${m.uid===ME.uid?'나':esc(m.name)}</span></div>`).join('')}
    <button class="wide" id="join">초대 코드로 참여하기</button><div style="height:12px"></div></div>`;
  const p=db.allow,tm=thisYm(),sm=(p?p.start:tm).split('-').map(Number),mv=p?allowAt(p,tm):0;
  const allow=`<div class="sec">내 용돈</div><div class="card">
    <div class="field af"><label for="amon">매달 받는 용돈</label><div class="amt"><input id="amon" inputmode="numeric" placeholder="0" value="${mv?mv.toLocaleString('ko-KR'):''}"><span>원</span></div></div>
    <div class="field af"><label for="abal">처음 남아있던 용돈</label><div class="amt"><input id="abal" inputmode="numeric" placeholder="0" value="${p&&p.startBal?p.startBal.toLocaleString('ko-KR'):''}"><span>원</span></div></div>
    <p class="note" style="margin-top:10px">${sm[0]}년 ${sm[1]}월부터 계산해요. 금액을 바꾸면 이번 달부터 적용돼요. 같이 쓰는 사람에게는 보이지 않아요.</p>
    <button class="wide" id="saveallow"${mv?'':' disabled'}>저장</button><div style="height:12px"></div></div>`;
  return share+`<div class="sec">고정 지출</div>`+recCard()+allow+`<div class="sec">앱을 열 때 먼저 보여줄 장부</div><div role="radiogroup">`+
    [['','전체','생활비와 용돈을 모두'],...BOOKS.map(([k,l])=>[k,l,l+'만'])].map(([k,l,s])=>o('book',k,l,s,SET.book)).join('')+
    `</div><div class="sec">내역 기본 보기</div><div role="radiogroup">`+
    [['cal','달력'],['list','목록']].map(([k,l])=>o('view',k,l,'',SET.view)).join('')+
    `</div><p class="note">화면 위 버튼으로 잠깐 바꾼 건 저장되지 않고, 다음에 열면 여기서 고른 장부와 보기로 시작해요.</p><button class="ghost logout" id="logout">로그아웃</button>`;
}
function headline(lead,total,list){
  return `<div class="head"><p>${st.m}월 ${st.book?BL[st.book]+' ':''}${lead}</p><h1>${won(total)}</h1>${splitLine(list)}</div>`;
}
function splitLine(list){
  if(st.book)return '';
  const s=k=>list.filter(e=>e.book===k).reduce((a,e)=>a+e.amount,0);
  return `<div class="split">${BOOKS.map(([k,l])=>`<span>${l} <b>${won(s(k))}</b></span>`).join('')}</div>`;
}
function listView(){
  const list=monthEx(),total=list.reduce((a,e)=>a+e.amount,0);
  let h=headline('지출',total,list);
  if(st.book==='ALLOWANCE')h+=allowCard();
  h+=`<div class="vt"><div class="seg">${[['cal','달력'],['list','목록']].map(([k,l])=>`<button data-view="${k}" aria-pressed="${VIEW===k}">${l}</button>`).join('')}</div></div>`;
  if(VIEW==='cal')return h+calView(list);
  if(!list.length)return h+`<div class="empty">아직 기록이 없어요.<br>+ 버튼으로 추가하세요.</div>`;
  return h+dayRows(list);
}
const pickSel=()=>{const t=iso(new Date());return t.startsWith(st.y+'-'+pad(st.m))?t:null};
function calView(list){
  const first=new Date(st.y,st.m-1,1).getDay(),last=new Date(st.y,st.m,0).getDate(),today=iso(new Date());
  const tot={};list.forEach(e=>tot[e.date]=(tot[e.date]||0)+e.amount);
  const mx=Math.max(1,...Object.values(tot));
  let h='<div class="card"><div class="cal" role="grid" aria-label="달력">'+WD.map(w=>`<div class="wd">${w}</div>`).join('');
  for(let i=0;i<first;i++)h+='<span class="c blank"></span>';
  for(let d=1;d<=last;d++){
    const ds=st.y+'-'+pad(st.m)+'-'+pad(d),v=tot[ds]||0,wd=(first+d-1)%7;
    h+=`<button class="c${wd===0?' sun':wd===6?' sat':''}${ds===today?' today':''}${v?' has':''}" style="--w:${v?Math.round(6+v/mx*22):0}%" data-day="${ds}" aria-pressed="${st.sel===ds}" aria-label="${dayLabel(ds)} ${v?won(v):'지출 없음'}"><b>${d}</b>${v?`<em${v>=1000000?' class="l"':''}>${v.toLocaleString('ko-KR')}</em>`:''}</button>`;
  }
  h+='</div></div>';
  if(!st.sel)return h+`<div class="empty" style="padding:24px 16px">${list.length?'날짜를 누르면 그날 지출이 보여요.':'아직 기록이 없어요.<br>+ 버튼으로 추가하세요.'}</div>`;
  const it=list.filter(e=>e.date===st.sel);
  if(!it.length)return h+`<div class="empty" style="padding:24px 16px">${dayLabel(st.sel)}에는 지출이 없어요.</div>`;
  return h+dayRows(it);
}
function dayRows(list){
  let h='';
  const days=[...new Set(list.map(e=>e.date))];
  for(const d of days){
    const it=list.filter(e=>e.date===d);
    h+=`<div class="card"><div class="day"><span>${dayLabel(d)}</span><span>${won(it.reduce((a,e)=>a+e.amount,0))}</span></div>`;
    h+=it.map(e=>{const al=e.book==='ALLOWANCE';
      // 용돈은 카테고리 없이 메모가 제목
      const sub=[st.book?null:BL[e.book],!al&&e.memo?catName(e.cat):null].filter(Boolean).join(' · ');
      return `<button class="row" data-edit="${e.id}">${ci(al?ALLOW:e.cat)}<span class="t"><div>${esc(e.memo||(al?'용돈':catName(e.cat)))}</div>${sub?`<small>${esc(sub)}</small>`:''}</span><span class="a">${won(e.amount)}</span></button>`}).join('')+'</div>';
  }
  return h;
}
function statsView(){
  const list=monthEx(),sum=list.reduce((a,e)=>a+e.amount,0);
  const map=new Map();list.forEach(e=>{const k=e.book==='ALLOWANCE'?ALLOW:e.cat;map.set(k,(map.get(k)||0)+e.amount)});
  const tot=[...map].sort((a,b)=>b[1]-a[1]);
  let h=headline('지출',sum,list);
  if(st.book==='ALLOWANCE')return h+allowCard();
  if(!tot.length)return h+`<div class="empty">이 달에는 지출이 없어요.</div>`;
  // 카테고리를 누르면 그 카테고리 내역이 바로 아래에 펼쳐진다 (다시 누르면 닫힘)
  h+='<div class="card">'+tot.map(([c,v])=>{const open=st.scat===c;
    let r=`<button class="row scat" data-scat="${c}" aria-expanded="${open}">${ci(c)}<span class="t"><div>${esc(catName(c))}</div><small>${(v/sum*100).toFixed(1)}%</small></span><span class="a">${won(v)}</span></button>`;
    if(open)r+='<div class="srows">'+list.filter(e=>(e.book==='ALLOWANCE'?ALLOW:e.cat)===c).map(e=>`<button class="row" data-edit="${e.id}"><span class="t"><div>${esc(e.memo||(e.book==='ALLOWANCE'?'용돈':catName(e.cat)))}</div><small>${dayLabel(e.date)}</small></span><span class="a">${won(e.amount)}</span></button>`).join('')+'</div>';
    return r}).join('')+'</div>';
  return h;
}
function catsView(){
  const n=id=>db.shared.filter(e=>e.cat===id).length;
  return `<form class="add" id="addcat"><input id="newcat" placeholder="새 카테고리" maxlength="20" autocomplete="off"><button class="btn" id="addbtn" disabled>추가</button></form>`+
  '<div class="card">'+sortedCats().map(c=>`<div class="cat">${ci(c.id,'s')}<span>${esc(c.name)}</span><small>${n(c.id)}건</small><button class="icon" data-ren="${c.id}" aria-label="이름 바꾸기"><svg viewBox="0 0 24 24"><path d="M4 20h4L19 9l-4-4L4 16z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg></button><button class="icon" data-del="${c.id}" aria-label="삭제"><svg viewBox="0 0 24 24"><path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg></button></div>`).join('')+'</div>'+
  `<button class="ghost danger" id="reset">내가 쓴 기록 모두 지우기</button>`;
}

const scrim=$('scrim');
const close=()=>{scrim.classList.remove('on');scrim.innerHTML=''};
scrim.addEventListener('click',e=>{if(e.target===scrim)close()});
document.addEventListener('keydown',e=>{if(e.key==='Escape')close()});
function dialog(title,body,okLabel,onOk,danger){
  scrim.innerHTML=`<div class="dlg" role="dialog" aria-modal="true">${title?`<h3>${title}</h3>`:''}${body}<div class="acts"><span class="sp"></span>${onOk?'<button class="ghost" data-x>취소</button>':''}<button class="ghost ${danger?'danger':''}" data-ok>${okLabel}</button></div></div>`;
  scrim.classList.add('on');
  scrim.querySelector('[data-x]')?.addEventListener('click',close);
  scrim.querySelector('[data-ok]').addEventListener('click',async()=>{if(!onOk||(await onOk())!==false)close()});
}

// 위에서부터 먼저 맞는 규칙을 쓴다
const RULES=[
 ['양가',/부모님|시댁|처가|친정|양가|시부모|장인|장모|시어머니|시아버지/],
 ['구독',/넷플릭스|유튜브 ?프리미엄|티빙|웨이브|디즈니|왓챠|쿠팡 ?와우|멜론|스포티파이|지니|구독|icloud|아이클라우드|구글 ?원/],
 ['공과금',/전기|가스|수도|난방|공과금/],
 ['주거/관리비',/관리비|월세|전세|대출|이자|집세/],
 ['보험',/보험|실비|실손/],
 ['여행',/여행|숙소|호텔|펜션|에어비앤비|항공|비행기|리조트/],
 ['교통',/버스|지하철|택시|카카오t|기차|ktx|srt|주유|기름|톨게이트|통행료|주차|교통카드|티머니|따릉이|킥보드|세차|정비/],
 ['통신비',/통신|핸드폰|휴대폰|폰요금|인터넷|skt|kt|lg ?u\+|알뜰폰/],
 ['카페/간식',/카페|커피|스타벅스|스벅|이디야|투썸|메가|컴포즈|빽다방|폴바셋|블루보틀|라떼|아메리카노|빵|베이커리|파리바게뜨|뚜레쥬르|케이크|디저트|아이스크림|배스킨|편의점 ?간식|과자|떡|도넛|던킨/],
 ['외식/배달',/식당|외식|점심|저녁|아침|식사|배달|배민|요기요|쿠팡이츠|치킨|피자|햄버거|버거|맥도날드|롯데리아|김밥|분식|국밥|라면|짜장|중식|일식|초밥|고기|삼겹|술|맥주/],
 ['식비',/마트|장보기|이마트|홈플러스|롯데마트|코스트코|트레이더스|식자재|반찬|과일|쌀|야채|채소|우유|계란|컬리|쿠팡 ?프레시|정육/],
 ['미용',/미용|헤어|커트|펌|염색|네일|왁싱|이발|바버|두피/],
 ['생활용품',/다이소|세제|휴지|화장지|샴푸|치약|칫솔|생활용품|올리브영|드럭|청소|수건|건전지|쓰레기봉투|종량제/],
 ['의료',/병원|약국|약|의원|치과|안과|피부과|한의원|진료|검진|처방|내과|정형외과|이비인후과/],
 ['문화/여가',/영화|cgv|메가박스|롯데시네마|공연|콘서트|전시|책|서점|교보|노래방|헬스|운동|볼링|필라테스|요가|보드 ?게임|보드카페|게임|pc방|스팀|닌텐도|플스|레고|프라모델|퍼즐|취미|공방|원데이 ?클래스|낚시|캠핑|등산/],
 ['경조사',/결혼|축의|부조|조의|장례|돌잔치|생일 ?선물|선물|부의/],
 ['의류/패션',/옷|의류|티셔츠|셔츠|바지|청바지|치마|원피스|자켓|재킷|패딩|코트|니트|양말|속옷|신발|운동화|구두|슬리퍼|가방|모자|무신사|지그재그|에이블리|29cm|w컨셉|유니클로|자라|탑텐|스파오|나이키|아디다스|뉴발란스|악세서리|액세서리/],
 ['쇼핑',/쇼핑|쿠팡|11번가|지마켓|g마켓|옥션|네이버 ?쇼핑|화장품/],
];
function suggest(memo){
  const m=memo.trim().toLowerCase();if(!m)return null;
  const cnt=new Map();
  db.shared.forEach(e=>{const em=(e.memo||'').trim().toLowerCase();if(em&&(em===m||(m.length>=2&&(em.includes(m)||m.includes(em)))))cnt.set(e.cat,(cnt.get(e.cat)||0)+(em===m?3:1))});
  if(cnt.size){const [cat]=[...cnt].sort((a,b)=>b[1]-a[1])[0];if(db.cats.some(c=>c.id===cat))return {cat,why:'전에 쓴 기록'}}
  for(const [name,re] of RULES)if(re.test(m)){const c=db.cats.find(x=>x.name===name);if(c)return {cat:c.id,why:'추천'}}
  return null;
}
// recur: 설정 > 고정 지출 추가 (날짜 대신 매달 며칠)
function editor(id,recur){
  const ex=id?db.ex.find(e=>e.id===id):null;
  const f=ex?{...ex}:{book:st.book||'LIVING',amount:0,cat:'',date:iso(new Date()),memo:''};
  if(!ex){const t=new Date();if(st.tab==='list'&&VIEW==='cal'&&st.sel)f.date=st.sel;else if(t.getFullYear()!==st.y||t.getMonth()+1!==st.m)f.date=st.y+'-'+pad(st.m)+'-01'}
  scrim.innerHTML=`<form class="sheet" id="ed" role="dialog" aria-modal="true"><div class="grab"></div><h2>${recur?'고정 지출 추가':ex?'지출 수정':'지출 추가'}</h2>${ex&&ex.book==='LIVING'&&ex.by&&db.share.members.length>1?`<p class="by">${esc(ex.by)}님이 기록했어요</p>`:''}
  <div class="seg" style="margin:0" id="edbook"></div>
  <div class="field"><label for="amt">금액</label><div class="amt"><input id="amt" inputmode="numeric" autocomplete="off" placeholder="0" value="${f.amount?f.amount.toLocaleString('ko-KR'):''}"><span>원</span></div></div>
  <div class="field"><label for="memo">어디에 썼나요? (메모, 선택)</label><input id="memo" maxlength="40" autocomplete="off" value="${esc(f.memo)}"></div>
  <div class="field" id="catf"><label>카테고리 <span class="sug" id="sug"></span></label><div class="chips" id="chips"></div></div>
  ${recur?`<div class="field"><label for="rday">매달 며칠</label><div class="amt"><input id="rday" inputmode="numeric" maxlength="2" autocomplete="off"><span>일</span></div><small class="fnote">매달 이 날짜가 되면 자동으로 들어가요. 31일처럼 없는 날은 그 달 마지막 날에 넣어요.</small></div>`:`<div class="field"><label for="dt">날짜</label><input type="date" id="dt" value="${f.date}" required></div>`}
  <div class="hint" id="hint"></div>
  <div class="acts">${ex?'<button type="button" class="ghost danger" id="del">삭제</button>':''}<span class="sp"></span><button type="button" class="ghost" id="cancel">취소</button><button class="btn" id="saveb">저장</button></div></form>`;
  scrim.classList.add('on');
  const sheet=$('ed');
  let picked=!!ex,rec=null;
  const draw=()=>{
    $('edbook').innerHTML=BOOKS.map(([k,l])=>`<button type="button" data-b="${k}" aria-pressed="${f.book===k}">${l}</button>`).join('');
    $('chips').innerHTML=sortedCats().map(c=>`<button type="button" class="chip" data-c="${c.id}" aria-pressed="${f.cat===c.id}"${rec&&rec.cat===c.id&&f.cat!==c.id?' data-rec':''}>${esc(c.name)}</button>`).join('');
    $('chips').querySelectorAll('[data-rec]').forEach(b=>b.classList.add('rec'));
    $('sug').textContent=rec?(f.cat===rec.cat&&!picked?'· '+rec.why+'으로 골랐어요':f.cat!==rec.cat?'· 추천: '+catName(rec.cat):''):'';
    // 용돈은 카테고리 없이 기록
    const al=f.book==='ALLOWANCE';$('catf').hidden=al;
    $('saveb').disabled=!(f.amount>0&&(al||f.cat)&&(recur?f.day>=1&&f.day<=31:f.date));
    $('hint').textContent=!f.amount||al?'':!f.cat?'카테고리를 골라주세요.':'';
  };
  draw();
  sheet.addEventListener('click',e=>{
    const b=e.target.closest('[data-b]'),c=e.target.closest('[data-c]');
    if(b){f.book=b.dataset.b;draw()}
    if(c){f.cat=c.dataset.c;picked=true;draw()}
  });
  $('amt').addEventListener('input',e=>{
    const d=e.target.value.replace(/\D/g,'').slice(0,12).replace(/^0+/,'');
    f.amount=d?Number(d):0;e.target.value=d?f.amount.toLocaleString('ko-KR'):'';draw();
  });
  $('dt')?.addEventListener('change',e=>{f.date=e.target.value;draw()});
  $('rday')?.addEventListener('input',e=>{const d=e.target.value.replace(/\D/g,'').replace(/^0+/,'').slice(0,2);e.target.value=d;f.day=Number(d)||0;draw()});
  $('memo').addEventListener('input',e=>{f.memo=e.target.value;rec=suggest(f.memo);if(rec&&!picked)f.cat=rec.cat;else if(!rec&&!picked)f.cat='';draw()});
  $('cancel').addEventListener('click',close);
  $('del')?.addEventListener('click',()=>dialog('이 지출을 삭제할까요?','','삭제',()=>{deleteDoc(doc(expCol(ex.book),ex.id))},true));
  sheet.addEventListener('submit',e=>{
    e.preventDefault();const al=f.book==='ALLOWANCE';
    if(recur){if(!(f.amount>0&&(al||f.cat)&&f.day>=1&&f.day<=31))return;addRec(f.book,f.amount,al?'':f.cat,f.memo.trim(),f.day);close();return render()}
    if(!(f.amount>0&&(al||f.cat)&&f.date))return;
    const r={id:ex?ex.id:'',book:f.book,amount:f.amount,cat:al?'':f.cat,date:f.date,memo:f.memo.trim(),
      by:ex?ex.by:ME.name,byUid:ex?ex.byUid:ME.uid,createdAt:ex?ex.createdAt:Date.now()};
    saveExpense(ex,r);
    const [y,m]=f.date.split('-').map(Number);st.y=y;st.m=m;if(VIEW==='cal')st.sel=f.date;
    close();render();
  });
  if(!ex)setTimeout(()=>$('amt')?.focus(),50);
}

$('prev').addEventListener('click',()=>{st.m--;if(st.m<1){st.m=12;st.y--}st.sel=pickSel();render()});
$('next').addEventListener('click',()=>{st.m++;if(st.m>12){st.m=1;st.y++}st.sel=pickSel();render()});
$('books').addEventListener('click',e=>{const b=e.target.closest('[data-book]');if(b){st.book=b.dataset.book||null;render()}});
$('nav').addEventListener('click',e=>{const b=e.target.closest('[data-tab]');if(b){st.tab=b.dataset.tab;render();scrollTo(0,0)}});
$('fab').addEventListener('click',()=>editor(''));
$('gear').addEventListener('click',()=>{PREV=st.tab;st.tab='set';render();scrollTo(0,0)});
$('back').addEventListener('click',()=>{st.tab=PREV;render()});
$('main').addEventListener('click',e=>{
  const dv=e.target.closest('[data-view]');if(dv){VIEW=dv.dataset.view;return render()}
  const dd=e.target.closest('[data-day]');if(dd){st.sel=st.sel===dd.dataset.day?null:dd.dataset.day;return render()}
  const so=e.target.closest('[data-set]');if(so){SET[so.dataset.set]=so.dataset.val;saveSet();if(so.dataset.set==='book')st.book=SET.book||null;else VIEW=SET.view;return render()}
  const ed=e.target.closest('[data-edit]');if(ed)return editor(ed.dataset.edit);
  const sc=e.target.closest('[data-scat]');if(sc){st.scat=st.scat===sc.dataset.scat?null:sc.dataset.scat;return render()}
  const rc=e.target.closest('[data-rcr]');if(rc)return recEdit(rc.dataset.rcr);
  const rn=e.target.closest('[data-ren]');
  if(rn){const c=db.cats.find(x=>x.id===rn.dataset.ren);
    dialog('이름 바꾸기',`<div class="field"><input id="rn" maxlength="20" value="${esc(c.name)}"></div>`,'저장',()=>{const v=$('rn').value.trim();if(!v)return false;updateDoc(doc(fs,'households',ME.hid,'categories',c.id),{name:v})});
    setTimeout(()=>$('rn')?.select(),30);return}
  const dl=e.target.closest('[data-del]');
  if(dl){const c=db.cats.find(x=>x.id===dl.dataset.del);
    if(db.shared.some(x=>x.cat===c.id))return dialog('',`<p>'${esc(c.name)}'에 기록된 지출이 있어서 삭제할 수 없어요. 이름을 바꾸거나 지출의 카테고리를 먼저 바꿔주세요.</p>`,'확인');
    return dialog(`'${esc(c.name)}' 삭제할까요?`,'','삭제',()=>{deleteDoc(doc(fs,'households',ME.hid,'categories',c.id))},true)}
  if(e.target.closest('[data-goset]')){PREV=st.tab;st.tab='set';render();return scrollTo(0,0)}
  if(e.target.id==='saveallow'){const b=e.target,n=id=>Number(($(id).value||'').replace(/\D/g,''))||0;
    saveAllowance(n('amon'),n('abal'));b.textContent='저장했어요';setTimeout(()=>{if(b.isConnected)b.textContent='저장'},1500);return}
  if(e.target.id==='addrec')return editor('',true);
  if(e.target.id==='copy'){const b=e.target;const done=()=>{b.textContent='복사했어요';setTimeout(()=>{if(b.isConnected)b.textContent='복사'},1500)};try{navigator.clipboard.writeText(db.share.code).then(done,done)}catch(_){done()}return}
  if(e.target.id==='join'){
    dialog('초대 코드로 참여하기',`<div class="field"><input id="jc" class="code" maxlength="6" autocomplete="off" placeholder="K7Q2MX"></div><p style="margin-top:12px">참여하면 내 생활비 기록이 그 가계부로 옮겨져요.</p><div class="hint" id="jh"></div>`,'참여',async()=>{
      const v=$('jc').value.trim().toUpperCase();
      if(!/^[A-Z0-9]{6}$/.test(v)){$('jh').textContent='6자리 코드를 넣어주세요.';return false}
      if(v===db.share.code){$('jh').textContent='내 가계부의 코드예요.';return false}
      $('jh').textContent='참여하는 중…';
      try{await joinHousehold(v)}catch(err){$('jh').textContent=err.message==='notfound'?'코드를 찾을 수 없어요.':'참여하지 못했어요. 인터넷 연결을 확인해주세요.';return false}
    });
    setTimeout(()=>$('jc')?.focus(),30);return}
  if(e.target.id==='logout'){dialog('로그아웃할까요?','<p>다시 로그인하면 기록이 그대로 있어요.</p>','로그아웃',()=>{signOut(auth)});return}
  if(e.target.id==='reset')return dialog('내가 쓴 기록을 모두 지울까요?','<p>내가 적은 생활비와 내 용돈 기록이 모두 사라져요. 같이 쓰는 사람의 기록과 카테고리는 남아요.</p>','지우기',async()=>{
    const docs=[...db.shared.filter(x=>x.byUid===ME.uid).map(x=>doc(fs,'households',ME.hid,'expenses',x.id)),...db.priv.map(x=>doc(fs,'users',ME.uid,'expenses',x.id))];
    for(let i=0;i<docs.length;i+=400){const b=writeBatch(fs);docs.slice(i,i+400).forEach(r=>b.delete(r));await b.commit()}
  },true);
});
$('main').addEventListener('input',e=>{if(e.target.id==='amon'||e.target.id==='abal'){const d=e.target.value.replace(/\D/g,'').replace(/^0+/,'').slice(0,10);e.target.value=d?Number(d).toLocaleString('ko-KR'):'';if(e.target.id==='amon')$('saveallow').disabled=!d}
if(e.target.id==='newcat')$('addbtn').disabled=!e.target.value.trim()});
$('main').addEventListener('submit',e=>{
  if(e.target.id!=='addcat')return;e.preventDefault();
  const v=$('newcat').value.trim();if(!v)return;
  if(db.cats.some(c=>c.name===v))return dialog('',`<p>'${esc(v)}' 카테고리가 이미 있어요.</p>`,'확인');
  const mx=Math.max(0,...db.cats.map(c=>c.sort));
  setDoc(doc(collection(fs,'households',ME.hid,'categories')),{name:v,sortOrder:mx+1});
  $('newcat').value='';$('addbtn').disabled=true;$('newcat').blur();
});

// ---------- 로그인 ----------
const startMsg=t=>{$('smsg').textContent=t||''};
$('gsign').addEventListener('click',async()=>{
  startMsg('');
  try{await signInWithPopup(auth,new GoogleAuthProvider())}
  catch(e){if(e.code!=='auth/popup-closed-by-user'&&e.code!=='auth/cancelled-popup-request')startMsg('로그인하지 못했어요. ('+(e.code||e.message)+')')}
});
// 전에 로그인했던 기기면 로그인 화면 없이 바로 연다 (Firestore 캐시로 그려지고, 로그인 확인은 뒤에서)
const SESS='gagyebu-session';
try{const c=JSON.parse(localStorage.getItem(SESS)||'null');if(c&&c.uid&&c.hid){ME=c;$('start').hidden=true;listen();render()}}catch(e){}
onAuthStateChanged(auth,async user=>{
  $('start').classList.remove('boot');
  if(!user){unsub.forEach(f=>f());unsub=[];ME=null;try{localStorage.removeItem(SESS)}catch(e){}$('start').hidden=false;$('gsign').disabled=false;return}
  const fast=ME&&ME.uid===user.uid;
  if(!fast){unsub.forEach(f=>f());unsub=[];$('start').hidden=false;$('gsign').disabled=true;startMsg('가계부를 불러오는 중…')}
  const name=user.displayName||(user.email||'나').split('@')[0];
  try{
    const hid=await ensureHousehold(user,name);
    try{await upgradeCategories(hid)}catch(e){}
    const same=fast&&ME.hid===hid;
    ME={uid:user.uid,name,hid};try{localStorage.setItem(SESS,JSON.stringify(ME))}catch(e){}
    $('start').hidden=true;startMsg('');
    if(!same)listen();render();
  }catch(e){
    if(fast)return;
    $('gsign').disabled=false;
    startMsg('가계부를 불러오지 못했어요. 인터넷 연결을 확인하고 다시 시도해주세요. ('+(e.code||e.message)+')');
  }
});
if('serviceWorker' in navigator)navigator.serviceWorker.register('sw.js').catch(()=>{});
