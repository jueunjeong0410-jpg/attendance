// 청년부 출석 앱 본체 (index.html에서 불러와요)
// 보안: 예전에는 index.html 안에 직접 적혀 있었는데, 따로 파일로 빼서
//   "페이지 안에 몰래 끼워 넣은 스크립트는 실행하지 않는다"(CSP)를 켤 수 있게 했어요.
/* ================= 설정: Firebase 프로젝트 (youth-attendance) ================= */
const firebaseConfig = {
  apiKey: "AIzaSyAErq67jqfL37f63R-Ei94UjRFSS77SCvk",
  authDomain: "youth-attendance-7a450.firebaseapp.com",
  projectId: "youth-attendance-7a450",
  storageBucket: "youth-attendance-7a450.firebasestorage.app",
  messagingSenderId: "235525226164",
  appId: "1:235525226164:web:be2bc56106f09c2875e1e1"
};
// 참고: 위 값은 비밀번호가 아니라 '어느 Firebase 프로젝트인지' 알려 주는 주소예요.
// 공개돼도 괜찮고, 실제 보호는 firestore.rules(보안 규칙)와 로그인이 맡아요.
const EDITOR_EMAIL = "editor@youth.app";   // 편집 계정 (목자용)
const VIEWER_EMAIL = "viewer@youth.app";   // 보기 계정 (목사님·부장님용)
const NEWFAMILY_EMAIL = "newfamily@youth.app";   // 새가족팀 계정 (새가족 출석·등록, 연락처, 구글 시트)
const LEGACY_YEAR = 2026;   // 연도 표시가 없는 예전 목장은 2026년 목장으로 봐요
const SHEET_URL = "https://docs.google.com/spreadsheets/d/172_ExrhP-i0CqmUnGhPo06DHBjwO3E8N4OOOdQmOmPg/edit";   // 출석현황 구글 시트
const NTFY_URL = "https://ntfy.sh";   // 휴대폰 푸시(ntfy). 채널 이름은 코드에 없고 Firebase(새가족팀만 읽기)에 있어요
const SHEET_SYNC_URL = "https://script.google.com/macros/s/AKfycbx3RPm4k2HpVWeWjBYOMtNrksZwiryGhPb-ul7iB1HQ-_YgWhDJ101PWJUbHX7kv6Jeng/exec";   // 구글 시트 스크립트의 웹 앱 주소 (비어 있으면 시트 신호를 보내지 않음)
/* ========================================================================== */

const FB='https://www.gstatic.com/firebasejs/10.12.2/';
const DEMO=!firebaseConfig.projectId;
const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const toast=(t,ms=2200)=>{const e=$('#toast');e.textContent=t;e.classList.add('on');clearTimeout(e._t);e._t=setTimeout(()=>e.classList.remove('on'),ms)};
const roleOf=em=>!em?'':em===NEWFAMILY_EMAIL?'nf':em===EDITOR_EMAIL?'edit':em===VIEWER_EMAIL?'view':'';
const ls={get(k){try{return localStorage.getItem(k)}catch(e){return null}},set(k,v){try{localStorage.setItem(k,v)}catch(e){}}};

/* ---------- 저장소 (Firebase 또는 체험 모드) ---------- */
let store;
if(!DEMO){
  const [{initializeApp},F,A]=await Promise.all([import(FB+'firebase-app.js'),import(FB+'firebase-firestore.js'),import(FB+'firebase-auth.js')]);
  const app=initializeApp(firebaseConfig),fs=F.getFirestore(app),auth=A.getAuth(app);
  store={
    onAuth:cb=>A.onAuthStateChanged(auth,u=>cb(roleOf(u&&u.email))),
    // 비밀번호 하나로 세 계정을 차례로 시도해요. '너무 많이 틀림' 같은 오류가 나면 바로 멈춰요(계정 잠김 방지).
    login:async pw=>{let last;for(const em of [NEWFAMILY_EMAIL,EDITOR_EMAIL,VIEWER_EMAIL]){
      try{await A.signInWithEmailAndPassword(auth,em,pw);return}catch(e){last=e;if(!/invalid|wrong|not-found|user-disabled/.test(e.code||''))throw e}}throw last},
    logout:()=>A.signOut(auth),
    onGroups:(cb,err)=>F.onSnapshot(F.collection(fs,'groups'),s=>cb(s.docs.map(d=>({...d.data(),id:d.id})),s.metadata.fromCache),err),
    onAtt:(date,cb,err)=>F.onSnapshot(F.query(F.collection(fs,'attendance'),F.where('date','==',date)),s=>cb(s.docs.map(d=>d.data())),err),
    setGroup:(id,d)=>F.setDoc(F.doc(fs,'groups',id),d),
    delGroup:id=>F.deleteDoc(F.doc(fs,'groups',id)),
    setAtt:(id,d)=>F.setDoc(F.doc(fs,'attendance',id),d),
    // 교인 명단(모두 읽기) · 연락처(새가족팀만) · 새가족팀 출석(주일마다 문서 하나)
    onMembers:(cb,err)=>F.onSnapshot(F.collection(fs,'members'),s=>cb(s.docs.map(d=>({...d.data(),id:d.id}))),err),
    getContact:async id=>{const d=await F.getDoc(F.doc(fs,'contacts',id));return d.exists()?d.data():null},
    getContacts:async()=>{const s=await F.getDocs(F.collection(fs,'contacts'));const o={};s.forEach(d=>{o[d.id]=d.data()});return o},
    // 목원 정보(군입대·제대·결혼 날짜, 메모): 목자·새가족팀이 적고, 로그인한 모두가 봐요
    onNotes:(cb,err)=>F.onSnapshot(F.collection(fs,'notes'),s=>{const o={};s.forEach(d=>{o[d.id]=d.data()});cb(o)},err),
    setNote:(id,n)=>F.setDoc(F.doc(fs,'notes',id),n),
    getNotify:async()=>{const d=await F.getDoc(F.doc(fs,'config','notify'));return d.exists()?d.data():null},
    addMember:async(id,m,c)=>{const b=F.writeBatch(fs);b.set(F.doc(fs,'members',id),m);b.set(F.doc(fs,'contacts',id),c);await b.commit()},
    setMember:(id,m)=>F.setDoc(F.doc(fs,'members',id),m),
    setContact:(id,c)=>F.setDoc(F.doc(fs,'contacts',id),c),
    // 여러 명 상태 한꺼번에 (재적/장기결석자/졸업). 400명씩 묶어서 저장
    setStatuses:async list=>{for(let i=0;i<list.length;i+=400){const b=F.writeBatch(fs);list.slice(i,i+400).forEach(([id,m])=>b.set(F.doc(fs,'members',id),m));await b.commit()}},
    // 사진(새가족팀만): 작게 줄인 JPEG 한 장
    // 큰 사진은 시트 스크립트가 'id__p1'… 조각으로 나눠 저장해요. 조각을 합쳐서 한 장으로
    getPhoto:async id=>{const d=await F.getDoc(F.doc(fs,'photos',id));if(!d.exists())return null;const p=d.data();
      if(!(p.parts>0)||p.data)return p;
      const parts=await Promise.all(Array.from({length:p.parts},(_,i)=>F.getDoc(F.doc(fs,'photos',id+'__p'+(i+1)))));
      return parts.every(x=>x.exists())?{...p,data:parts.map(x=>x.data().data||'').join('')}:p},
    setPhoto:(id,p)=>F.setDoc(F.doc(fs,'photos',id),p),
    onWelcome:(date,cb,err)=>F.onSnapshot(F.doc(fs,'welcome',date),d=>cb(d.exists()?d.data():null),err),
    checkIn:(date,mid,name)=>F.setDoc(F.doc(fs,'welcome',date),{date,checked:{[mid]:{name,at:new Date().toISOString()}},updatedAt:new Date().toISOString()},{merge:true}),
    checkOut:(date,mid)=>F.updateDoc(F.doc(fs,'welcome',date),new F.FieldPath('checked',mid),F.deleteField(),'updatedAt',new Date().toISOString()),
  };
}else{
  const load=()=>{try{return JSON.parse(localStorage.getItem('demo'))||null}catch(e){return null}};
  let D=load()||{},role='';D={groups:{},att:{},members:{},contacts:{},welcome:{},photos:{},notes:{},...D};const subs=new Set();
  const emit=()=>{ls.set('demo',JSON.stringify(D));subs.forEach(f=>f())};
  const sub=f=>{subs.add(f);setTimeout(f,0);return()=>subs.delete(f)};
  let authCb=()=>{};
  store={
    onAuth:cb=>{authCb=cb;cb(role)},
    login:async pw=>{role={'1234':'edit','0000':'view','5678':'nf'}[pw]||'';if(!role)throw{code:'auth/invalid-credential'};authCb(role)},
    logout:async()=>{role='';authCb('')},
    onGroups:cb=>sub(()=>cb(Object.values(D.groups),false)),
    onAtt:(date,cb)=>sub(()=>cb(Object.values(D.att).filter(a=>a.date===date))),
    setGroup:async(id,d)=>{D.groups[id]={...d,id};emit()},
    delGroup:async id=>{delete D.groups[id];emit()},
    setAtt:async(id,d)=>{D.att[id]=d;emit()},
    onMembers:cb=>sub(()=>cb(Object.entries(D.members).map(([id,m])=>({...m,id})))),
    getContact:async id=>{if(role!=='nf')throw{code:'permission-denied'};return D.contacts[id]||null},
    getContacts:async()=>{if(role!=='nf')throw{code:'permission-denied'};return JSON.parse(JSON.stringify(D.contacts))},
    onNotes:cb=>sub(()=>cb(JSON.parse(JSON.stringify(D.notes)))),
    setNote:async(id,n)=>{if(role!=='edit'&&role!=='nf')throw{code:'permission-denied'};if(!D.members[id])throw{code:'permission-denied'};D.notes[id]=n;emit()},
    getNotify:async()=>{if(role!=='nf')throw{code:'permission-denied'};return (D.config||{}).notify||null},
    addMember:async(id,m,c)=>{if(D.members[id])throw{code:'already-exists'};D.members[id]=m;D.contacts[id]=c;emit()},
    setMember:async(id,m)=>{D.members[id]=m;emit()},
    setContact:async(id,c)=>{D.contacts[id]=c;emit()},
    setStatuses:async list=>{if(role!=='nf')throw{code:'permission-denied'};list.forEach(([id,m])=>{D.members[id]=m});emit()},
    getPhoto:async id=>{if(role!=='nf')throw{code:'permission-denied'};const p=D.photos[id];if(!p)return null;
      if(!(p.parts>0)||p.data)return p;const ps=Array.from({length:p.parts},(_,i)=>D.photos[id+'__p'+(i+1)]);
      return ps.every(Boolean)?{...p,data:ps.map(x=>x.data||'').join('')}:p},
    setPhoto:async(id,p)=>{if(role!=='nf')throw{code:'permission-denied'};if(!D.members[id])throw{code:'permission-denied'};D.photos[id]=p;emit()},
    onWelcome:(date,cb)=>sub(()=>cb(D.welcome[date]||null)),
    checkIn:async(date,mid,name)=>{const w=D.welcome[date]||{date,checked:{}};w.checked[mid]={name,at:new Date().toISOString()};D.welcome[date]=w;emit()},
    checkOut:async(date,mid)=>{if(D.welcome[date])delete D.welcome[date].checked[mid];emit()}
  };
  window.__store=store;   // 체험 모드 전용: 테스트에서 권한 확인용 (실제 Firebase 모드에는 없음)
  const w=$('#warn');w.hidden=false;w.innerHTML='<b>체험 모드</b> · Firebase 설정 전이라 이 기기에만 저장돼요. 목자 <b>1234</b>, 보기 <b>0000</b>, 새가족팀 <b>5678</b>';
}

/* ---------- 구글 시트에 '업데이트해 줘' 신호 ----------
   저장이 성공하면 시트 스크립트에 신호만 보내요(데이터는 안 보냄). 시트는 Firebase에서 직접 읽어요.
   여러 번 연달아 저장하면(예: 목장 13개 만들기) 3초 동안 모았다가 한 번만 보내요. */
let pingT=null;
const pingSheet=()=>{if(!SHEET_SYNC_URL)return;clearTimeout(pingT);
  pingT=setTimeout(()=>{try{fetch(SHEET_SYNC_URL,{method:'POST',mode:'no-cors',keepalive:true}).catch(()=>{})}catch(e){}},3000)};
['setGroup','delGroup','setAtt','addMember','setMember','setContact','setStatuses','setNote','checkIn','checkOut'].forEach(k=>{const f=store[k];store[k]=async(...a)=>{const r=await f(...a);pingSheet();return r}});

/* ---------- 상태 ---------- */
let groups=[],att={},loaded=false,serverOk=false,role='',unG=null,members=[],unM=null,welcome=null,unW=null,notes={},unN=null;
let view='dashboard',open=new Set(),gid=ls.get('gid')||'',draft=null,editing=false,unAtt=null,cSub='check',nOpen='';
const pad=n=>String(n).padStart(2,'0');
/* ---------- 연도: 해마다 목장·목원이 바뀌어요. 목장은 연도별로 따로 두고, 지난 연도 기록은 고칠 수 없어요 ---------- */
const kNow=()=>new Date(Date.now()+9*3600e3);   // 한국 시간
const thisYear=()=>kNow().getUTCFullYear();
const yearOpen=y=>y>=thisYear()||(y===thisYear()-1&&kNow().getUTCMonth()===0);   // 새해 1월 한 달 동안은 작년 기록을 마저 고칠 수 있어요
const gYear=g=>Number(g.year)||LEGACY_YEAR;
/* 출석 기록은 한 달(31일) 전까지만 새로 넣거나 고칠 수 있어요 */
const EDIT_DAYS=31;
const oldestEditable=()=>{const x=new Date(today()+'T12:00');x.setDate(x.getDate()-EDIT_DAYS);return fmt(x)};
const recOpen=d=>d>=oldestEditable()&&d<=today();
const curYear=()=>Number(date.slice(0,4));
const fmt=d=>d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate());
const lastSunday=()=>{const d=new Date();d.setDate(d.getDate()-d.getDay());return fmt(d)};
/* 미래 날짜는 고를 수 없어요: 달력에서 회색으로 보이고, ▶ 버튼도 흐리게 막혀요 */
const today=()=>kNow().toISOString().slice(0,10);   // 한국 날짜
const plus=(d,n)=>{const x=new Date(d+'T12:00');x.setDate(x.getDate()+n);return fmt(x)};
let date=lastSunday();
const dateUI=()=>{$('#date').value=date;$('#date').max=today();const nx=$('#next'),no=plus(date,7)>today();nx.disabled=no;nx.title=no?'미래 날짜는 고를 수 없어요':'다음 주일'};
dateUI();
const shift=n=>setDate(plus(date,n));
$('#prev').onclick=()=>shift(-7);$('#next').onclick=()=>shift(7);
$('#date').onchange=e=>e.target.value&&setDate(e.target.value);
function setDate(d){if(d>today()){toast('미래 날짜는 고를 수 없어요');d=today()}date=d;dateUI();draft=null;subAtt();render()}

const parseMembers=t=>t.split(/\n/).map(s=>s.trim()).filter(Boolean).map(s=>({name:s.replace(/\*$/,'').trim(),isNew:/\*$/.test(s)}));
const memberText=ms=>(ms||[]).map(m=>m.name+(m.isNew?'*':'')).join('\n');
/* 목장 명단의 이름 ↔ 교인 명단 연결. 같은 이름이 여럿(동명이인)이면 목자가 골라요 */
const active=()=>members.filter(m=>(m.status||'active')!=='left');
const dups=()=>dupNameSet(members);
const L=m=>nameLabel(m,dups());   // 동명이인은 '나동명05'처럼 생년 두 자리를 붙여 보여요
const candidates=name=>{name=cleanName(name);const c=active().filter(m=>m.name===name);if(c.length)return c;
  const x=name.match(/^(.+?)(\d{2})$/);return x?active().filter(m=>m.name===x[1]&&String(m.birthYear||'').slice(2)===x[2]):[]};
const mLabel=m=>[m.birthYear?String(m.birthYear).slice(2)+'년생':'',m.hint||''].filter(Boolean).join(' · ');
let linkSel={};   // 명단 수정 중 고른 연결: 이름 → 교인 id ('' = 모름)
const resolveMid=(name,prev)=>{if(name in linkSel)return linkSel[name]||undefined;const c=candidates(name);
  if(prev&&c.some(m=>m.id===prev))return prev;return c.length===1?c[0].id:undefined};
/* 실수로 만든 빈 기본 목장 숨기기: 연도 표시가 없는 예전 목장(=2026)이 있는데 '2026_g01' 같은 빈 '1목장'이 또 생긴 경우.
   이름·목자·명단이 모두 비어 있을 때만 숨겨요(이름을 바꾸거나 명단을 넣으면 다시 보여요) */
const strayDefault=g=>/^\d{4}_g\d\d$/.test(g.id)&&/^\d+목장$/.test(String(g.name||''))&&!g.leader&&!(g.members||[]).length
  &&groups.some(o=>!o.year&&gYear(o)===Number(g.year));
const sorted=()=>groups.filter(g=>gYear(g)===curYear()&&!strayDefault(g)).sort((a,b)=>(a.order??99)-(b.order??99)||String(a.name).localeCompare(b.name,'ko',{numeric:true}));
const errMsg=e=>e?.code==='permission-denied'?'권한이 없어요. 다시 로그인해 주세요':'저장 실패: 인터넷 연결을 확인해 주세요';

/* ---------- 대시보드 ---------- */
function stats(g){
  const a=att[g.id];
  // present = 목장모임까지 참석(O), worship = 예배만(△), absent = 결석(X)
  if(a){const o=a.present||[],w=a.worship||[],x=a.absent||[];return{sub:true,present:o,worship:w,came:o.length+w.length,absent:x,newP:a.newPresent||[],guests:a.guests||[],guestN:(a.guests||[]).length,total:o.length+w.length+x.length,a}}
  return{sub:false,present:[],worship:[],came:0,absent:[],newP:[],guests:[],guestN:0,total:(g.members||[]).length,a:null};
}
function renderDash(){
  const gs=sorted();let P=0,T=0,N=0,G=0,S=0,M=0;
  // 불일치(목자 쪽 누락·새가족팀 쪽 누락)는 새가족팀이 그날 체크를 했을 때만 따져요
  const W0=Object.keys(checked()).length,R0=W0?reconcile(gs,att,checked(),members):null,mis={};
  if(R0)[['s',R0.shepMiss],['n',R0.nfMiss]].forEach(([k,l])=>l.forEach(x=>{const o=mis[x.g.id]=mis[x.g.id]||{s:[],n:[]};o[k].push(x.name)}));
  $('#rows').innerHTML=gs.map(g=>{const s=stats(g),mm=mis[g.id],mn=mm?mm.s.length+mm.n.length:0;P+=s.came;M+=s.present.length;T+=s.total;N+=s.newP.length;G+=s.guestN;S+=s.sub?1:0;
    const pct=s.total?Math.round(s.came/s.total*100):0,isOpen=open.has(g.id);
    const when=s.a?.submittedAt?new Date(s.a.submittedAt).toLocaleString('ko-KR',{month:'numeric',day:'numeric',hour:'numeric',minute:'2-digit'}):'';
    const chip=(n,c='')=>`<span class="chip ${c}">${esc(n)}</span>`;
    return `<div class="row${mn?' mis':''}"><button data-open="${esc(g.id)}" aria-expanded="${isOpen}">
      <span class="rname">${esc(g.name)}<small>목자 ${esc(g.leader||'-')}</small>${s.sub?'<span class="badge ok">제출</span>':'<span class="badge no">미제출</span>'}${mn?`<span class="badge mis">불일치 ${mn}명</span>`:''}</span>
      <span class="rnum">${s.sub?s.came:'–'}<small> / ${s.total}명</small></span>
      <span class="bar"><i style="width:${pct}%"></i></span></button>
      ${!isOpen?'':`<div class="detail">${mn?`<h3 style="color:var(--red)">목자 체크 ↔ 새가족팀 체크 불일치 ${mn}명</h3>
        ${mm.s.length?`<p class="note">목자 쪽 누락: 새가족팀은 출석으로 체크했는데 목자는 결석으로 냈어요.</p><div class="chips">${mm.s.map(n=>chip(n,'n')).join('')}</div>`:''}
        ${mm.n.length?`<p class="note">새가족팀 쪽 누락: 목자는 출석으로 냈는데 새가족팀 체크에는 없어요.</p><div class="chips">${mm.n.map(n=>chip(n,'w')).join('')}</div>`:''}`:''}${s.sub?`
        <h3>출석 ${s.came}명 · 목장모임까지 O ${s.present.length}명</h3><div class="chips">${s.present.map(n=>s.newP.includes(n)?chip(n+' · 새가족','p n'):chip(n,'p')).join('')||'<span class="note">없음</span>'}</div>
        ${s.worship.length?`<h3>예배만 △ ${s.worship.length}명</h3><div class="chips">${s.worship.map(n=>chip(n+(s.newP.includes(n)?' · 새가족':''),'w')).join('')}</div>`:''}
        <h3>결석 ${s.absent.length}명</h3><div class="chips">${s.absent.map(n=>chip(n)).join('')||'<span class="note">없음</span>'}</div>
        ${s.guestN?`<h3>방문자 ${s.guestN}명</h3><div class="chips">${s.guests.map(n=>chip(n,'n')).join('')}</div>`:''}
        <p class="note">${esc(when)} 제출${s.a.by?' · '+esc(s.a.by):''}</p>`
        :`<h3>아직 제출 전이에요 · 명단 ${s.total}명</h3><div class="chips">${(g.members||[]).map(m=>chip(m.name)).join('')}</div>`}</div>`}</div>`}).join('')
    ||`<div class="empty">${loaded?'아직 목장이 없어요. ‘출석체크’ 탭에서 목장을 만들어 주세요.':'불러오는 중…'}</div>`;
  const memos=gs.filter(g=>att[g.id]&&String(att[g.id].note||'').trim());
  $('#memos').innerHTML=memos.map(g=>`<div class="memo"><b>${esc(g.name)}</b><span class="note"> 목자 ${esc(g.leader||'-')}</span><p>${esc(att[g.id].note)}</p></div>`).join('')
    ||'<div class="empty">이번 주에 남긴 메모가 없어요.</div>';
  // 큰 숫자 = 공식 출석: 목자 체크(O·△)와 새가족팀 체크 중 한 곳이라도 체크한 사람
  const W=W0,O=R0?R0.official:P;
  $('#tTotal').innerHTML=`${O}<span> / ${T}명</span>`;
  const r=T?Math.min(100,Math.round(O/T*100)):0;$('#tRate').textContent=`출석률 ${r}% · ${date.replace(/-/g,'.')} 주일`+(W?` · 목자 체크 ${P} · 새가족팀 체크 ${W}`:'');$('#tMeter').style.width=r+'%';
  $('#kSub').textContent=`${S} / ${gs.length}`;$('#kGroup').textContent=M+'명';$('#kNew').textContent=N+'명';$('#kGuest').textContent=G+'명';
  document.querySelectorAll('[data-open]').forEach(b=>b.onclick=()=>{const id=b.dataset.open;open.has(id)?open.delete(id):open.add(id);renderDash()});
}

/* ---------- 출석체크 (명단 수정 포함) ---------- */
function renderLogin(box){
  box.innerHTML=`<div class="panel"><h2 style="margin-top:0">청년부 교인 전용</h2>
  <p class="note" style="margin-top:0">출석 정보는 교인만 볼 수 있어요. 안내받은 비밀번호를 입력해 주세요.</p>
  <div class="field"><label for="pw">비밀번호</label>
  <input type="password" id="pw" autocomplete="current-password" placeholder="비밀번호 입력"></div>
  <div class="actions"><button class="btn" id="pwGo">들어가기</button><span class="note" id="pwMsg"></span></div>
  <p class="note">한 번 들어오면 이 기기에서는 로그인이 유지돼요. 공용 기기라면 다 쓴 뒤 로그아웃해 주세요.</p></div>`;
  const go=async()=>{$('#pwGo').disabled=true;try{await store.login($('#pw').value.trim())}catch(e){
    const c=e.code||'';$('#pwMsg').textContent=/invalid|wrong|password/.test(c)?'비밀번호가 맞지 않아요':/too-many/.test(c)?'여러 번 틀려서 잠시 막혔어요. 몇 분 뒤 다시 해 주세요':'로그인 실패: 잠시 후 다시 시도하세요';
    $('#pw').value='';$('#pw').focus();$('#pwGo').disabled=false}};
  $('#pwGo').onclick=go;
  // 주의: 엔터일 때만 제출. (예전 코드는 엔터가 아닌 키를 모두 막아서 글자가 안 쳐졌음)
  $('#pw').addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.isComposing)go()});
}
/* 출석체크(목자) 위쪽 메뉴: [출석 체크] [목원 정보] */
const checkSeg=()=>`<div class="seg" role="tablist" aria-label="출석체크 메뉴"><button role="tab" id="cTabC" data-csub="check" aria-selected="${cSub==='check'}">출석 체크</button><button role="tab" id="cTabI" data-csub="info" aria-selected="${cSub==='info'}">목원 정보</button></div>`;
function bindCheckSeg(){document.querySelectorAll('[data-csub]').forEach(b=>b.onclick=()=>{if(cSub===b.dataset.csub)return;cSub=b.dataset.csub;nOpen='';renderCheck()})}
/* 목원 정보: 군입대·제대·결혼 날짜와 메모. 교인 명단과 연결된 사람만 적을 수 있어요 */
const midOfRoster=m=>rosterMid(m,uniqueNames(members));
const ymdDot=d=>esc(String(d||'').replace(/-/g,'.'));   // 화면(HTML)에 넣는 값이라 특수문자는 글자로 바꿔요
function serving(n,t=today()){return !!(n&&n.enlist&&n.enlist<=t&&!(n.discharge&&n.discharge<=t))}
function noteBadges(n){if(!n)return '';const b=[];
  if(serving(n))b.push(`<span class="badge st-break">군 복무 중${n.discharge?' · '+ymdDot(n.discharge)+' 제대':''}</span>`);
  else if(n.discharge&&n.discharge<=today())b.push(`<span class="badge st-left">${ymdDot(n.discharge)} 제대</span>`);
  else if(n.enlist)b.push(`<span class="badge st-left">${ymdDot(n.enlist)} 입대 예정</span>`);
  if(n.married)b.push(`<span class="badge st-left">${ymdDot(n.married)} 결혼</span>`);return b.join('')}
// 군입대·제대는 남자만, 여자는 결혼만 보여요('메인' 시트 성별). 성별을 모르면 모두 보여요
const genderOf=id=>(members.find(x=>x.id===id)||{}).gender||'';
const milOk=id=>genderOf(id)!=='여';
function noteRow(m){const id=midOfRoster(m),n=id?notes[id]:null,opened=id&&nOpen===id,mil=milOk(id);
  return `<div class="nrow"><div class="wr"><button class="wname" data-nopen="${esc(id)}" ${id?'':'disabled'} aria-expanded="${!!opened}"><b>${esc(m.name)}</b> ${noteBadges(n)}
    ${n&&n.memo?`<span class="note nmemo">${esc(n.memo.split('\n')[0].slice(0,40))}</span>`:''}${id?'':'<span class="note"> · 교인 명단과 연결되지 않아 적을 수 없어요(‘명단 수정’에서 연결)</span>'}</button></div>
    ${opened?`<div class="panel nedit">${mil?`<div class="grid2"><div class="field"><label for="nEn">군입대</label><input type="date" id="nEn" value="${esc(n?.enlist||'')}"></div>
      <div class="field"><label for="nDi">제대</label><input type="date" id="nDi" value="${esc(n?.discharge||'')}"></div></div>`:''}
      <div class="field" style="max-width:50%"><label for="nMa">결혼</label><input type="date" id="nMa" value="${esc(n?.married||'')}"></div>
      <div class="field"><label for="nMemo">메모 (장기결석 사유 등)</label><textarea id="nMemo" rows="3" placeholder="${esc(m.name)} 장기결석 사유: ">${esc(n?.memo||'')}</textarea></div>
      <div class="actions"><button class="btn sm" id="nSave">저장</button><button class="btn ghost sm" id="nCancel">닫기</button><span class="note" id="nMsg"></span></div></div>`:''}</div>`}
function bindNotes(box,ms){box.querySelectorAll('[data-nopen]').forEach(b=>b.onclick=()=>{const id=b.dataset.nopen;if(!id)return;nOpen=nOpen===id?'':id;renderCheck()});
  const sv=box.querySelector('#nSave');if(!sv)return;
  box.querySelector('#nCancel').onclick=()=>{nOpen='';renderCheck()};
  sv.onclick=async()=>{const cur=notes[nOpen]||{},en=$('#nEn')?$('#nEn').value:(cur.enlist||''),di=$('#nDi')?$('#nDi').value:(cur.discharge||''),ma=$('#nMa').value,memo=$('#nMemo').value.trim().slice(0,1000),msg=$('#nMsg');
    if(en&&di&&di<en){msg.textContent='제대일이 입대일보다 앞이에요';return}
    sv.disabled=true;try{await store.setNote(nOpen,{enlist:en,discharge:di,married:ma,memo,updatedAt:new Date().toISOString()});toast('저장했어요');nOpen='';renderCheck()}
    catch(e){msg.textContent=errMsg(e);sv.disabled=false}}}
function renderCheck(){
  const box=$('#checkBody');
  if(role!=='edit'){box.innerHTML=`<div class="panel"><h2 style="margin-top:0">${role==='nf'?'새가족팀으로 들어오셨어요':'보기 전용으로 들어오셨어요'}</h2>
    <p>목장 출석 체크와 명단 수정은 <b>목자 비밀번호</b>로 들어와야 할 수 있어요.${role==='nf'?' 새가족 출석은 ‘새가족’ 탭에서 해 주세요.':' 목자라면 로그아웃한 뒤 목자 비밀번호로 다시 들어와 주세요.'}</p>
    <button class="btn ghost" id="lo2">로그아웃</button></div>`;$('#lo2').onclick=()=>store.logout();return}
  const gs=sorted(),locked=!yearOpen(curYear());
  if(locked){box.innerHTML=`<div class="panel"><h2 style="margin-top:0">${curYear()}년은 지난 연도예요</h2>
    <p>지난 연도 출석과 명단은 기록을 지키기 위해 고칠 수 없어요. 대시보드에서 보기만 할 수 있어요.</p></div>`;return}
  // 휴대폰에 저장된 옛 목록(비어 있을 수 있음)만 받은 상태에서는 '만들기'를 보여 주지 않아요. 서버 목록을 받은 뒤에만
  if(!gs.length&&!serverOk){box.innerHTML='<div class="empty">불러오는 중…</div>';return}
  if(!gs.length){
    box.innerHTML=`<div class="empty"><p>${curYear()}년 목장이 아직 없어요.</p><div class="actions" style="justify-content:center">
      <button class="btn" id="make13">목장 13개 한 번에 만들기</button></div>
      <p class="note">${curYear()}년 목장 ‘1목장’~‘13목장’이 만들어져요. 지난 연도 목장과 기록은 그대로 남아요. 이름·목자·명단은 각 목장에서 ‘명단 수정’으로 바꾸면 돼요.</p></div>`;
    $('#make13').onclick=async e=>{
      if(!await askYesNo(`${curYear()}년 목장 13개를 새로 만들까요?`,'올해 목장이 정말 없을 때만 눌러 주세요'))return;
      if(sorted().length||!serverOk){toast('이미 목장이 있어요');render();return}   // 그사이 목록이 들어왔으면 만들지 않아요
      e.target.disabled=true;try{const Y=curYear();for(let i=1;i<=13;i++){const id=Y+'_g'+pad(i);await store.setGroup(id,{id,year:Y,name:i+'목장',leader:'',members:[],order:i})}toast('목장 13개를 만들었어요')}catch(err){toast(errMsg(err));e.target.disabled=false}};
    return;
  }
  if(!gs.find(g=>g.id===gid))gid=gs[0].id;
  const g=gs.find(x=>x.id===gid),a=att[g.id],ms=g.members||[];
  const picker=`<div class="gpick">${gs.map(x=>`<button class="gp" data-g="${esc(x.id)}" aria-pressed="${x.id===g.id}">${esc(x.name)}<small>${att[x.id]?'✓ 제출됨':esc(x.leader||'')}</small></button>`).join('')}</div>`;
  const foot=`<div class="foot"><button class="btn ghost sm" id="addG">+ 목장 추가</button><button class="btn ghost sm" id="logout">로그아웃</button></div>`;
  if(editing){
    box.innerHTML=picker+`<div class="panel"><h2 style="margin-top:0">${esc(g.name)} 명단 수정</h2>
      <div class="grid2"><div class="field"><label for="en">목장 이름</label><input type="text" id="en" value="${esc(g.name)}"></div>
      <div class="field"><label for="el">목자</label><input type="text" id="el" value="${esc(g.leader||'')}"></div></div>
      <div class="field"><label for="em">명단 · 한 줄에 한 명, 새가족은 이름 뒤에 *</label><textarea id="em" placeholder="김하늘&#10;이소망&#10;박은혜*">${esc(memberText(ms))}</textarea></div>
      <div class="links" id="links" aria-live="polite"></div>
      <div class="field" style="max-width:160px"><label for="eo">표시 순서</label><input type="number" id="eo" value="${g.order??''}"></div>
      <div class="actions"><button class="btn" id="eSave">저장</button><button class="btn ghost" id="eCancel">취소</button><button class="btn ghost" id="eDel">목장 삭제</button></div></div>`+foot;
    const prevMid=Object.fromEntries(ms.filter(m=>m.mid).map(m=>[m.name,m.mid]));
    const drawLinks=()=>{const list=parseMembers($('#em').value);if(!members.length){$('#links').innerHTML='';return}
      $('#links').innerHTML=`<p class="note" style="margin:0 0 6px">교인 명단과 연결 · 새가족팀 출석과 맞춰 보는 데 써요</p>`+list.map(m=>{const c=candidates(m.name),mid=resolveMid(m.name,prevMid[m.name]);
        if(c.length>1)return `<div class="lk warn"><b>${esc(m.name)}</b> 동명이인 ${c.length}명 · <select data-lk="${esc(m.name)}" aria-label="${esc(m.name)} 누구인지 고르기"><option value="">누구인지 골라 주세요</option>${c.map(x=>`<option value="${esc(x.id)}" ${x.id===mid?'selected':''}>${esc(L(x))} (${esc(mLabel(x)||'정보 없음')})</option>`).join('')}</select></div>`;
        if(c.length===1)return `<div class="lk ok">✓ ${esc(m.name)} <span class="note">${esc(mLabel(c[0]))}</span></div>`;
        return `<div class="lk no">○ ${esc(m.name)} <span class="note">교인 명단에 없어요 · 새가족팀에 등록을 부탁해 주세요</span></div>`}).join('');
      $('#links').querySelectorAll('[data-lk]').forEach(sel=>sel.onchange=()=>{linkSel[sel.dataset.lk]=sel.value})};
    $('#em').addEventListener('input',drawLinks);drawLinks();
    $('#eSave').onclick=async()=>{const name=$('#en').value.trim();if(!name)return toast('목장 이름을 적어 주세요');
      // 연결된 동명이인은 명단 이름도 '나동명05'처럼 바꿔 저장해요(출석 기록·시트에도 그대로 남게)
      const roster=parseMembers($('#em').value).map(m=>{const mid=resolveMid(m.name,prevMid[m.name]);if(!mid)return m;const x=members.find(y=>y.id===mid);return {...m,name:x?L(x):m.name,mid}});
      try{await store.setGroup(g.id,{...g,year:gYear(g),name,leader:$('#el').value.trim(),members:roster,order:Number($('#eo').value)||g.order||99});editing=false;draft=null;toast('저장했어요');render()}catch(e){toast(errMsg(e))}};
    $('#eCancel').onclick=()=>{editing=false;renderCheck()};
    const del=$('#eDel');del.onclick=async()=>{if(del.dataset.sure!=='1'){del.dataset.sure='1';del.textContent='정말 삭제할까요?';del.className='btn danger';return}
      try{await store.delGroup(g.id);editing=false;gid='';toast('삭제했어요')}catch(e){toast(errMsg(e))}};
  }else if(cSub==='info'){
    box.innerHTML=checkSeg()+picker+`<div class="ghead"><h2>${esc(g.name)} 목원 정보 <span class="note">목자 ${esc(g.leader||'-')}</span></h2></div>
      <p class="note">군입대·제대·결혼 날짜와 메모(장기결석 사유 등)를 적어 두면 새가족팀과 구글 시트에도 보여요. 이름을 눌러 적어 주세요.</p>
      <div class="wlist" id="nList">${ms.map(m=>noteRow(m)).join('')||'<div class="empty">명단이 비어 있어요.</div>'}</div>`+foot;
    bindCheckSeg();bindNotes(box,ms);
  }else{
    // 상태: 'O' = 목장모임까지 참석, 'W' = 예배만(△), '' = 결석(X)
    if(!draft||draft.gid!==g.id){const st=new Map();(a?.present||[]).forEach(n=>st.set(n,'O'));(a?.worship||[]).forEach(n=>st.set(n,'W'));
      draft={gid:g.id,st,guests:(a?.guests||[]).join(', '),note:a?.note||''}}
    const S=n=>draft.st.get(n)||'';
    const cntText=()=>{let o=0,w=0;ms.forEach(m=>{const v=S(m.name);if(v==='O')o++;else if(v==='W')w++});return `<b>${o+w}</b> / ${ms.length}명 출석 <span class="note">(O ${o} · △ ${w})</span>`};
    const paint=(b,n)=>{const v=S(n);b.setAttribute('aria-pressed',v==='O'?'true':v==='W'?'mixed':'false');b.querySelector('.dot').textContent=v==='W'?'△':'✓';$('#cnt').innerHTML=cntText()};
    const ro=!recOpen(date);   // 한 달이 지난 날짜: 보기만
    box.innerHTML=checkSeg()+picker+`<div class="ghead"><h2>${esc(g.name)} <span class="note">목자 ${esc(g.leader||'-')}</span></h2><button class="btn ghost sm" id="edit">명단 수정</button></div>
    ${ro?`<p class="lockmsg">한 달이 지난 기록이라 고칠 수 없어요. ${oldestEditable().replace(/-/g,'.')} 이후 기록만 고칠 수 있어요.</p>`:''}
    <p class="note">${a?'이미 제출된 기록이 있어요. 고쳐서 다시 제출하면 덮어써요.':ms.length?'이름을 누르면 O(목장모임까지 참석), <b>꾹 누르면 △(예배만)</b>예요.':'명단이 비어 있어요. ‘명단 수정’을 눌러 이름을 넣어 주세요.'}</p>
    ${ms.length&&!ro?`<div class="actions"><button class="btn ghost sm" id="all">전체 출석</button><button class="btn ghost sm" id="none">전체 해제</button></div>`:''}
    <div class="members">${ms.map(m=>{const v=S(m.name);return `<button class="m" ${ro?'disabled':''} data-n="${esc(m.name)}" aria-pressed="${v==='O'?'true':v==='W'?'mixed':'false'}"><span class="dot">${v==='W'?'△':'✓'}</span><span>${esc(m.name)}${m.isNew?'<br><em>새가족</em>':''}</span></button>`}).join('')}</div>
    <div class="field"><label for="guests">방문자 (처음 온 사람, 쉼표로 구분)</label><input type="text" id="guests" value="${esc(draft.guests)}" placeholder="예: 홍길동, 김철수"></div>
    <div class="field"><label for="memo">메모 (선택) · 대시보드 맨 아래에 목장별로 모여요</label><textarea id="memo" rows="3" placeholder="기도제목, 결석 사유 등">${esc(draft.note)}</textarea></div>
    ${ro?'':`<div class="sticky"><span id="cnt">${cntText()}</span><button class="btn" id="submit">${a?'다시 제출':'제출하기'}</button></div>`}`+foot;
    bindCheckSeg();
    $('#edit').onclick=()=>{editing=true;linkSel={};renderCheck()};
    // 짧게 누르기: 결석↔O (△이면 결석으로), 꾹 누르기(0.5초): △
    box.querySelectorAll('.m').forEach(b=>{const n=b.dataset.n;let t=null,longDone=false;
      const cancel=()=>{clearTimeout(t);t=null};
      b.addEventListener('pointerdown',()=>{longDone=false;cancel();t=setTimeout(()=>{longDone=true;draft.st.set(n,'W');paint(b,n);if(navigator.vibrate)try{navigator.vibrate(30)}catch(e){}},500)});
      ['pointerup','pointerleave','pointercancel'].forEach(ev=>b.addEventListener(ev,cancel));
      b.addEventListener('contextmenu',e=>e.preventDefault());
      b.addEventListener('click',()=>{if(longDone){longDone=false;return}draft.st.set(n,S(n)==='O'?'':S(n)==='W'?'':'O');paint(b,n)});
    });
    if(ms.length&&!ro){$('#all').onclick=()=>{ms.forEach(m=>draft.st.set(m.name,'O'));renderCheck()};$('#none').onclick=()=>{draft.st.clear();renderCheck()}}
    $('#guests').oninput=e=>draft.guests=e.target.value;$('#memo').oninput=e=>draft.note=e.target.value;
    if(ro){$('#guests').disabled=true;$('#memo').disabled=true}
    if(!ro)$('#submit').onclick=async e=>{e.target.disabled=true;
      const is=v=>m=>S(m.name)===v;
      const rec={date,gid:g.id,groupName:g.name,leader:g.leader||'',present:ms.filter(is('O')).map(m=>m.name),worship:ms.filter(is('W')).map(m=>m.name),absent:ms.filter(is('')).map(m=>m.name),
        newPresent:ms.filter(m=>m.isNew&&S(m.name)).map(m=>m.name),guests:draft.guests.split(/[,，\n]/).map(s=>s.trim()).filter(Boolean),
        note:draft.note.trim(),by:g.leader||'',submittedAt:new Date().toISOString(),
        ids:Object.fromEntries(ms.filter(m=>m.mid).map(m=>[m.name,m.mid]))};   // 이름 → 교인 id (대조용)
      try{await store.setAtt(`${date}_${g.id}`,rec);toast(`${g.name} ${rec.present.length+rec.worship.length}명 제출 완료`);draft=null;render()}
      catch(err){toast(errMsg(err));e.target.disabled=false}};
  }
  box.querySelectorAll('.gp').forEach(b=>b.onclick=()=>{gid=b.dataset.g;ls.set('gid',gid);draft=null;editing=false;renderCheck()});
  $('#addG').onclick=async()=>{const Y=curYear(),id=Y+'_g'+Date.now().toString(36),order=Math.max(0,...gs.map(x=>x.order||0))+1;
    try{await store.setGroup(id,{id,year:Y,name:'새 목장',leader:'',members:[],order});gid=id;editing=true;toast('목장을 추가했어요. 이름을 정해 주세요')}catch(e){toast(errMsg(e))}};
  $('#logout').onclick=()=>store.logout();
}

/* ---------- 대조: 새가족팀 체크 ↔ 목자 체크 ----------
   공식 출석 = 둘 중 한 곳이라도 체크한 사람(합집합). 사람 비교는 교인 id로 해요(동명이인 구분). */
// reconcile(목장들, 목장 기록, 새가족팀 체크)는 report.js에 있어요 (앱·시트 스크립트가 같은 계산을 써요)
function drawRecon(){const el=$('#wRecon');if(!el)return;
  const R=reconcile(sorted(),att,checked(),members),chip=(x,c='')=>`<span class="chip ${c}">${esc(x.name)}${x.g?` <small>${esc(x.g.name)}</small>`:''}</span>`;
  const sec=(title,list,c,help)=>list.length?`<h3>${title} ${list.length}명</h3>${help?`<p class="note">${help}</p>`:''}<div class="chips">${list.map(x=>chip(x,c)).join('')}</div>`:'';
  const byG={};[...R.shepMiss,...R.nfMiss].forEach(x=>{byG[x.g.name]=(byG[x.g.name]||0)+1});
  const W=Object.keys(checked()).length,mn=W?R.shepMiss.length+R.nfMiss.length:0,bd=$('#wMisN');
  if(bd){bd.hidden=!mn;bd.textContent=mn}
  el.innerHTML=`<div class="tally recon">
    <div class="kpis"><div class="kpi"><span>목자 쪽 누락</span><b>${R.shepMiss.length}명</b></div>
    <div class="kpi"><span>새가족팀 쪽 누락</span><b>${R.nfMiss.length}명</b></div>
    <div class="kpi"><span>목장 없음</span><b>${R.noGroup.length}명</b></div></div></div>
    ${Object.keys(byG).length?`<p class="note">불일치 목장: ${Object.entries(byG).map(([n,c])=>`${esc(n)} ${c}명`).join(' · ')}</p>`:''}
    ${sec('목자 쪽 누락',R.shepMiss,'n','새가족팀은 출석으로 체크했는데 목자는 결석으로 냈어요.')}
    ${sec('새가족팀 쪽 누락',R.nfMiss,'w','목자는 출석으로 냈는데 새가족팀 체크에는 없어요.')}
    ${sec('목장 미제출',R.notSubmitted,'','소속 목장이 아직 출석을 내지 않았어요.')}
    ${sec('목장 없음 · 배정 필요',R.noGroup,'','올해 어느 목장 명단에도 없어요.')}
    ${sec('교인 명단과 연결 안 됨',R.unlinked,'','목장 명단의 이름이 교인 명단과 연결되지 않아 비교할 수 없어요. 목자에게 명단 수정을 부탁해 주세요.')}
    ${!R.shepMiss.length&&!R.nfMiss.length&&!R.noGroup.length&&!R.notSubmitted.length&&!R.unlinked.length?'<div class="empty">불일치가 없어요.</div>':''}`;
}

/* ---------- 새가족 등록 알림 (회계팀 휴대폰 푸시) ----------
   새가족팀 휴대폰에서 바로 ntfy로 보내요(구글 서버에서 보내면 ntfy가 막을 때가 있어서).
   받을 채널 이름은 Firebase config/notify 문서에 있고 새가족팀만 읽을 수 있어요. 설정이 없으면 보내지 않아요(null). */
async function alertNewcomer(label,reg){
  let cfg;try{cfg=await store.getNotify()}catch(e){return false}
  const topic=cfg&&cfg.newcomerTopic;if(!topic)return null;
  const message=`기쁜 소식! 새가족이 등록했습니다. 헌금봉투를 새로 만들어주세요!\n\n이름: ${label}\n등록한 날: ${reg}`;
  for(let i=0;i<3;i++){
    try{const r=await fetch(NTFY_URL,{method:'POST',body:JSON.stringify({topic,title:'[청년부] 새가족 등록',message,tags:['tada']})});if(r.ok)return true}catch(e){}
    await new Promise(r=>setTimeout(r,1500*(i+1)));
  }
  return false;
}

/* ---------- 새가족팀: 이름 검색 출석, 연락처, 새가족 등록 ---------- */
let wq='',wOpen='',wReg=false,wSub='check';const cCache={},pCache={};
/* 교적: 상태 이름(출결버스와 같게), 필터, 여러 명 선택 */
const ST={active:'재적',break:'장기결석자',left:'졸업'},stOf=m=>m.status||'active';
let mF='active',mq='',mOpen='';
/* 월별 생일자: 생일(연락처의 생년월일)은 새가족팀만 읽을 수 있어요. 처음 열 때 한 번 불러와요 */
let bMonth=Number(today().slice(5,7)),allC=null,allCAt=0;
async function loadContacts(){if(allC&&Date.now()-allCAt<60000)return allC;allC=await store.getContacts();allCAt=Date.now();return allC}
// 그 달 생일자(재적만)를 목장별로: [{g:'가목장', list:[{day, m}]}], 미배정은 맨 뒤
function bdayGroups(month,contacts){const asg=yearAssign(),out={};
  members.filter(m=>stOf(m)==='active').forEach(m=>{const b=String((contacts[m.id]||{}).birth||'');if(!/^\d{4}-\d{2}-\d{2}$/.test(b)||Number(b.slice(5,7))!==month)return;
    const g=(asg[m.id]||'').replace(/\(목자\)$/,'')||'';(out[g]=out[g]||[]).push({day:Number(b.slice(8,10)),m})});
  const order=sorted().map(g=>g.name);
  return Object.keys(out).sort((a,b)=>(a===''?1:0)-(b===''?1:0)||(order.indexOf(a)+1||99)-(order.indexOf(b)+1||99)||a.localeCompare(b,'ko'))
    .map(g=>({g,list:out[g].sort((x,y)=>x.day-y.day||x.m.name.localeCompare(y.m.name,'ko'))}))}
const gLabel=n=>/목장$/.test(n)?n:n+' 목장';   // '가목자' → '가목자 목장', '가목장'은 그대로
async function drawBday(){const el=$('#bBody');if(!el)return;$('#bTitle').textContent=`${bMonth}월 생일자`;
  let c;try{c=await loadContacts()}catch(e){el.innerHTML=`<p>${esc(errMsg(e))}</p>`;return}
  if(!el.isConnected)return;
  const gs=bdayGroups(bMonth,c),cakes=gs.filter(x=>x.g).length,total=gs.reduce((n,x)=>n+x.list.length,0);
  const noBirth=members.filter(m=>stOf(m)==='active'&&!/^\d{4}-\d{2}-\d{2}$/.test(String((c[m.id]||{}).birth||''))).length;
  el.innerHTML=`<div class="bstat"><div><span>생일자</span><b id="bTotal">${total}명</b></div><div><span>케이크 필요한 목장</span><b id="bCakes">${cakes}곳</b></div></div>
    ${gs.map(x=>`<div class="bgrp"><h3>${x.g?esc(gLabel(x.g)):'목장 미배정'} <span class="note">${x.list.length}명</span></h3>
      <div class="chips">${x.list.map(o=>`<span class="chip">${bMonth}/${o.day} ${esc(L(o.m))}</span>`).join('')}</div></div>`).join('')||'<div class="empty">이 달 생일자가 없어요.</div>'}
    <p class="note">재적 교인만 세요. 생일 정보가 없는 재적 ${noBirth}명은 빠져 있어요(교인 카드에서 넣을 수 있어요).</p>`}
// 이미지로 저장: 그 달 생일자 목록을 PNG 한 장으로 그려서 내려받아요
async function saveBdayImage(){let c;try{c=await loadContacts()}catch(e){toast(errMsg(e));return}
  const gs=bdayGroups(bMonth,c),W=720,pad=40,lh=50,cv=document.createElement('canvas'),Y=curYear();
  const lines=[];gs.forEach(x=>{lines.push({h:`${x.g?gLabel(x.g):'목장 미배정'} (${x.list.length}명)`});
    let row='';x.list.forEach(o=>{const t=`${bMonth}/${o.day} ${L(o.m)}`;if((row+'   '+t).length>28){lines.push({t:row});row=t}else row=row?row+'   '+t:t});if(row)lines.push({t:row})});
  const cakes=gs.filter(x=>x.g).length,total=gs.reduce((n,x)=>n+x.list.length,0);
  cv.width=W;cv.height=pad*2+110+Math.max(1,lines.length)*lh;const g=cv.getContext('2d');
  g.fillStyle='#ffffff';g.fillRect(0,0,cv.width,cv.height);g.fillStyle='#1f5c3f';g.fillRect(0,0,W,90);
  g.fillStyle='#ffffff';g.font='bold 40px "Pretendard","Apple SD Gothic Neo",sans-serif';g.fillText(`${bMonth}월 생일자`,pad,60);
  g.font='20px "Pretendard","Apple SD Gothic Neo",sans-serif';g.textAlign='right';g.fillText(`강서성결교회 청년부 · ${total}명 · 케이크 ${cakes}곳`,W-pad,58);g.textAlign='left';
  let y=90+pad+10;g.fillStyle='#222';
  if(!lines.length){g.font='22px sans-serif';g.fillText('이 달 생일자가 없어요.',pad,y+8)}
  lines.forEach(l=>{if(l.h){g.font='bold 28px "Pretendard","Apple SD Gothic Neo",sans-serif';g.fillStyle='#1f5c3f';g.fillText(l.h,pad,y+8)}else{g.font='26px "Pretendard","Apple SD Gothic Neo",sans-serif';g.fillStyle='#222';g.fillText(l.t,pad+16,y+8)}y+=lh});
  const name=`birthday-${Y}-${String(bMonth).padStart(2,'0')}.png`;   // 영문 파일 이름: 일부 브라우저가 한글 이름을 지워요
  cv.toBlob(b=>{if(!b){toast('이미지를 만들지 못했어요');return}const u=URL.createObjectURL(b),a=document.createElement('a');a.href=u;a.download=name;document.body.appendChild(a);a.click();a.remove();
    setTimeout(()=>URL.revokeObjectURL(u),4000);toast('생일자 이미지를 저장했어요')},'image/png')}
// 올해 목장 배정: 교인 id → 목장 이름 (명단 연결 → 하나뿐인 이름, 목자는 '(목자)')
function yearAssign(y=curYear()){const uniq=uniqueNames(members),map={};
  groups.filter(g=>gYear(g)===y&&!strayDefault(g)).sort((a,b)=>(a.order??99)-(b.order??99)).forEach(g=>{
    (g.members||[]).forEach(x=>{const id=rosterMid(x,uniq);if(id&&!map[id])map[id]=g.name});
    const ln=groupLeader(g,uniq),lid=ln&&uniq[ln];if(lid&&!map[lid])map[lid]=g.name+'(목자)'});return map}
const memberIdFor=(name,birth)=>'m_'+birth.replace(/-/g,'')+'_'+name.replace(/[\/\s]+/g,'');   // 시트 가져오기와 같은 규칙
const fmtPhone=v=>{let d=String(v||'').replace(/\D/g,'');if(d.length===10&&d[0]==='1')d='0'+d;
  return d.length===11?d.slice(0,3)+'-'+d.slice(3,7)+'-'+d.slice(7):d.length===10?d.slice(0,3)+'-'+d.slice(3,6)+'-'+d.slice(6):''};
const checked=()=>welcome?.checked||{};
function renderWelcome(){
  const box=$('#welcomeBody');
  if(role==='edit'){box.innerHTML=`<div class="panel"><h2 style="margin-top:0">목자로 들어오셨어요</h2>
    <p>새가족 출석 체크와 등록은 <b>새가족팀 비밀번호</b>로 들어와야 할 수 있어요. 목장 출석은 ‘출석체크’ 탭에서 해 주세요.</p>
    <button class="btn ghost" id="lo3">로그아웃</button></div>`;$('#lo3').onclick=()=>store.logout();return}
  if(role!=='nf'){box.innerHTML=`<div class="panel"><h2 style="margin-top:0">새가족팀 전용이에요</h2><p>새가족팀 비밀번호로 들어와야 볼 수 있어요.</p></div>`;return}
  if(typing('#v-welcome')&&box.querySelector('#ws')){drawWResults();drawWTodo();drawWChecked();drawRecon();drawMembers();return}
  const open=yearOpen(curYear()),n=Object.keys(checked()).length;
  box.innerHTML=`<div class="seg" role="tablist" aria-label="새가족 페이지">
      <button role="tab" id="wTabC" data-wsub="check" aria-controls="wPaneC" aria-selected="${wSub==='check'}">출석 체크</button>
      <button role="tab" id="wTabM" data-wsub="roster" aria-controls="wPaneM" aria-selected="${wSub==='roster'}">교적</button>
      <button role="tab" id="wTabB" data-wsub="bday" aria-controls="wPaneB" aria-selected="${wSub==='bday'}">생일</button>
      <button role="tab" id="wTabP" data-wsub="place" aria-controls="wPaneP" aria-selected="${wSub==='place'}">목장 배치</button>
      <button role="tab" id="wTabR" data-wsub="recon" aria-controls="wPaneR" aria-selected="${wSub==='recon'}">대조<span class="badge mis" id="wMisN" hidden></span></button></div>
    <div id="wPaneC" role="tabpanel" aria-labelledby="wTabC" ${wSub==='check'?'':'hidden'}>
    <div class="ghead"><h2>새가족팀 출석 <span class="note">${date.replace(/-/g,'.')} 주일 · <b id="wN">${n}</b>명</span></h2>
    ${open?'<button class="btn sm" id="wRegBtn">+ 새가족 등록</button>':''}</div>
    ${!open?'<p class="note">지난 연도 기록은 고칠 수 없어요. 보기만 할 수 있어요.</p>':!recOpen(date)?`<p class="lockmsg">한 달이 지난 날짜라 출석 체크는 고칠 수 없어요. ${oldestEditable().replace(/-/g,'.')} 이후만 돼요.</p>`:''}
    <div id="wRegBox"></div>
    <div class="field"><label for="ws">이름 검색</label><input type="search" id="ws" placeholder="이름 두세 글자" autocomplete="off" value="${esc(wq)}"></div>
    <div id="wCard"></div>
    <div id="wRes" class="wlist"></div>
    <div id="wTodoBox"><h3>아직 출석 안 한 사람 <span class="note" id="wTodoN"></span></h3><div id="wTodo" class="wlist scrollbox" tabindex="0" aria-label="아직 출석 안 한 사람"></div></div>
    <h3>오늘 출석 체크한 사람</h3><div id="wChk" class="wlist scrollbox" tabindex="0" aria-label="오늘 출석 체크한 사람"></div></div>
    <div id="wPaneM" role="tabpanel" aria-labelledby="wTabM" ${wSub==='roster'?'':'hidden'}>
    <div class="ghead"><h2>교적 <span class="note" id="mN"></span></h2></div>
    <div class="filt" id="mFilt" role="group" aria-label="상태로 보기"></div>
    <div class="field"><label for="mq">이름 검색</label><input type="search" id="mq" placeholder="이름 두세 글자" autocomplete="off" value="${esc(mq)}"></div>
    <div id="mCard"></div><div id="mList" class="wlist"></div></div>
    <div id="wPaneB" role="tabpanel" aria-labelledby="wTabB" ${wSub==='bday'?'':'hidden'}>
    <div class="ghead"><div class="actions" style="margin:0;align-items:center"><button class="btn ghost sm" id="bPrev" aria-label="이전 달">◀</button>
      <h2 style="margin:0" id="bTitle"></h2><button class="btn ghost sm" id="bNext" aria-label="다음 달">▶</button></div>
      <button class="btn sm" id="bSave">이미지로 저장</button></div>
    <div id="bBody"><div class="empty">불러오는 중…</div></div></div>
    <div id="wPaneP" role="tabpanel" aria-labelledby="wTabP" ${wSub==='place'?'':'hidden'}><div id="pBody"></div></div>
    <div id="wPaneR" role="tabpanel" aria-labelledby="wTabR" ${wSub==='recon'?'':'hidden'}>
    <h2 style="margin-top:0">대조 · 새가족팀 체크 ↔ 목자 체크</h2><div id="wRecon"></div></div>`;
  box.querySelectorAll('[data-wsub]').forEach(b=>b.onclick=()=>{wSub=b.dataset.wsub;
    box.querySelectorAll('[data-wsub]').forEach(x=>x.setAttribute('aria-selected',String(x===b)));
    $('#wPaneC').hidden=wSub!=='check';$('#wPaneM').hidden=wSub!=='roster';$('#wPaneB').hidden=wSub!=='bday';$('#wPaneR').hidden=wSub!=='recon';$('#wPaneP').hidden=wSub!=='place';if(wSub==='bday')drawBday();if(wSub==='place')drawPlace()});
  $('#bPrev').onclick=()=>{bMonth=bMonth===1?12:bMonth-1;drawBday()};$('#bNext').onclick=()=>{bMonth=bMonth===12?1:bMonth+1;drawBday()};
  $('#bSave').onclick=saveBdayImage;
  $('#mq').oninput=e=>{mq=e.target.value;drawMembers()};
  $('#ws').oninput=e=>{wq=e.target.value;drawWResults();drawWTodo()};
  if(open)$('#wRegBtn').onclick=()=>{wReg=!wReg;drawWReg()};
  drawWReg();drawWResults();drawWTodo();drawWChecked();drawWCard();drawRecon();drawMembers();drawMCard();if(wSub==='bday')drawBday();if(wSub==='place')drawPlace();
}
/* ---------- 목장 배치 (새가족팀) ----------
   연도마다 목장이 따로 있어요. 연중에 옮겨도 지난 출석 기록은 그때 목장 그대로 남고, 다음 해 목장은 미리 짜 둘 수 있어요 */
let pYear=0,pEdit='',pq='',pXl=false,pPlan=null,pMulti=false;const pPicks=new Set();
const placeGroups=y=>groups.filter(g=>gYear(g)===y&&!strayDefault(g)).sort((a,b)=>(a.order??99)-(b.order??99)||String(a.name).localeCompare(b.name,'ko',{numeric:true}));
// 교인 id → 그 해 목장 id (목자는 목장 명단에 없어도 그 목장)
function placeMap(y){const uniq=uniqueNames(members),map={};
  placeGroups(y).forEach(g=>{(g.members||[]).forEach(x=>{const id=rosterMid(x,uniq);if(id&&!map[id])map[id]=g.id});
    const ln=groupLeader(g,uniq),lid=ln&&uniq[ln];if(lid&&!map[lid])map[lid]=g.id});return map}
const unplaced=y=>{const map=placeMap(y);return members.filter(m=>stOf(m)!=='left'&&!map[m.id]).sort((a,b)=>L(a).localeCompare(L(b),'ko'))};
function drawPlace(){const box=$('#pBody');if(!box)return;
  if(!pYear)pYear=curYear();
  const Y=pYear,gs=placeGroups(Y),open=yearOpen(Y),uniq=uniqueNames(members),byId=Object.fromEntries(members.map(m=>[m.id,m]));
  const years=[...new Set([curYear(),curYear()+1,...groups.map(gYear)])].filter(y=>y>=curYear()-1).sort();   // 작년은 목장이 있을 때만
  const un=unplaced(Y),q=pq.trim(),hit=n=>!q||String(n).includes(q);
  [...pPicks].forEach(id=>{if(!byId[id])pPicks.delete(id)});
  const picked=[...pPicks].map(id=>byId[id]).filter(Boolean),pm=placeMap(Y);
  const chip=(id,name)=>hit(name)?`<button class="pchip${pPicks.has(id)?' on':''}" data-pp="${esc(id||'')}" ${id&&open?'':'disabled'} aria-pressed="${pPicks.has(id)}">${esc(name)}${id&&byId[id]&&stOf(byId[id])==='break'?' <small>장기결석</small>':''}</button>`:'';
  let h=`<div class="ghead"><h2>목장 배치</h2><div class="filt" role="group" aria-label="연도">${years.map(y=>`<button data-py="${y}" aria-pressed="${y===Y}">${y}년</button>`).join('')}</div></div>`;
  if(!pMulti&&pPicks.size>1){const last=[...pPicks].pop();pPicks.clear();pPicks.add(last)}
  if(!open)h+=`<p class="note">지난 연도 목장은 고칠 수 없어요. 보기만 할 수 있어요.</p>`;
  if(picked.length&&open){const one=picked.length===1?picked[0]:null;
    h+=`<div class="panel pmove" id="pMove"><b>${one?esc(L(one))+'</b> 님을':esc(picked.length+'명')+'</b>을'} 옮길 목장${one?'':` <span class="note">${esc(picked.map(L).join(', '))}</span>`}
      <div class="actions"><select id="pTo" aria-label="옮길 목장">${gs.map(g=>`<option value="${esc(g.id)}" ${one&&pm[one.id]===g.id?'disabled':''}>${esc(g.name)}${g.leader&&g.leader!==g.name?' ('+esc(g.leader)+')':''}</option>`).join('')}</select>
      <button class="btn sm" id="pGo">옮기기</button>${picked.some(m=>pm[m.id])?'<button class="btn ghost sm" id="pOut">미배정으로</button>':''}<button class="btn ghost sm" id="pX">${one?'취소':'선택 해제'}</button></div>
      ${pMulti?`<div class="actions"><span class="note">상태 바꾸기</span><button class="btn ghost sm" data-pst="active">재적으로</button><button class="btn ghost sm" data-pst="break">장기결석자로</button></div>`:''}</div>`}
  if(open)h+=`<div class="actions" style="margin-top:0"><button class="btn ghost sm" id="pMultiBtn" aria-pressed="${pMulti}">${pMulti?'선택 끝':'여러 명 선택'}</button><button class="btn ghost sm" id="pXlBtn" aria-pressed="${pXl}">${pXl?'엑셀 편성 닫기':'엑셀 표 붙여 넣어 편성'}</button></div>`;
  if(pXl&&open)h+=drawPlaceXl(Y,gs);
  if(!gs.length&&!pXl){const prev=placeGroups(Y-1);
    h+=`<div class="empty"><p>${Y}년 목장이 아직 없어요.</p>${open?`<div class="actions" style="justify-content:center">
      ${prev.length?`<button class="btn" id="pCopy">${Y-1}년 목장 그대로 가져와서 만들기</button>`:''}<button class="btn ghost" id="pNew">빈 목장 하나 만들기</button></div>
      <p class="note">${prev.length?`${Y-1}년 목장 ${prev.length}개의 이름·목자·명단을 그대로 복사해요. 복사한 뒤 사람을 옮기면 돼요. `:''}엑셀 표가 있으면 ‘엑셀 표 붙여 넣어 편성’을 눌러도 돼요. 지난 연도 기록은 그대로 남아요.</p>`:''}</div>`;
    box.innerHTML=h;bindPlace(Y,gs);return}
  if(gs.length){
  h+=`<div class="field"><label for="pq">이름 검색</label><input type="search" id="pq" placeholder="이름 두세 글자" autocomplete="off" value="${esc(pq)}"></div>`;
  const unHit=un.filter(m=>hit(L(m)));
  h+=`<div class="panel"><div class="ghead"><h3 style="margin:0">미배정 <span class="note">${un.length}명 · ${pMulti?'이름을 눌러 여러 명 고르세요':'이름을 누르고 목장을 고르세요'}</span></h3>
    ${open&&pMulti&&unHit.length?`<button class="btn ghost sm" id="pAll">${unHit.every(m=>pPicks.has(m.id))?'모두 해제':'모두 고르기'}</button>`:''}</div>
    <div class="pchips">${un.map(m=>chip(m.id,L(m))).join('')||`<span class="note">${un.length?'검색 결과가 없어요':'모두 배치했어요'}</span>`}</div></div>`;
  gs.forEach(g=>{const ms=g.members||[];const ed=pEdit===g.id;const chips=ms.map(x=>chip(rosterMid(x,uniq),x.name)).join('');
    if(q&&!chips&&!String(g.name).includes(q))return;
    h+=`<div class="panel pgrp" data-pg="${esc(g.id)}"><div class="ghead"><h3 style="margin:0">${esc(g.name)} <span class="note">${ms.length}명</span></h3>
      ${open?`<div class="actions" style="margin:0;gap:6px"><button class="btn ghost sm" data-pe="${esc(g.id)}">${ed?'닫기':'수정'}</button><button class="btn ghost sm pdel" data-pd="${esc(g.id)}" aria-label="${esc(g.name)} 목장 삭제" title="목장 삭제"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M9 3h6l1 2h4v2H4V5h4l1-2zm-3 6h12l-1 12H7L6 9zm4 2v8h2v-8h-2zm4 0v8h-2v-8h2z"/></svg></button></div>`:''}</div>
      ${ed?`<div class="field"><label for="pgN">목장 이름 <span class="note">(목자 이름으로 적어요)</span></label><input type="text" id="pgN" value="${esc(g.name)}"></div>
        <div class="actions"><button class="btn sm" id="pgS">저장</button></div>`:''}
      <div class="pchips">${chips||`<span class="note">${ms.length?'검색 결과가 없어요':'아직 목원이 없어요'}</span>`}</div></div>`});
  if(open)h+=`<div class="actions"><button class="btn ghost sm" id="pNew">+ 목장 추가</button></div>`;}
  box.innerHTML=h;bindPlace(Y,gs)}
function bindPlace(Y,gs){const box=$('#pBody');
  box.querySelectorAll('[data-py]').forEach(b=>b.onclick=()=>{pYear=Number(b.dataset.py);pPicks.clear();pEdit='';pPlan=null;drawPlace()});
  box.querySelectorAll('[data-pp]').forEach(b=>b.onclick=()=>{const id=b.dataset.pp;if(pPicks.has(id))pPicks.delete(id);else{if(!pMulti)pPicks.clear();pPicks.add(id)}drawPlace();const mv=$('#pMove');if(mv)mv.scrollIntoView({block:'nearest'})});
  box.querySelectorAll('[data-pe]').forEach(b=>b.onclick=()=>{pEdit=pEdit===b.dataset.pe?'':b.dataset.pe;drawPlace()});
  box.querySelectorAll('[data-pd]').forEach(b=>b.onclick=async()=>{const g=gs.find(x=>x.id===b.dataset.pd);if(!g)return;const n=(g.members||[]).length;
    if(!await askYesNo('정말 삭제할까요?',`${g.name} 목장${n?` · 목원 ${n}명은 미배정이 돼요`:''}. 지난 출석 기록은 그대로 남아요`))return;
    b.disabled=true;try{await store.delGroup(g.id);if(pEdit===g.id)pEdit='';toast(`${g.name} 목장을 삭제했어요`);drawPlace()}catch(e){toast(errMsg(e));b.disabled=false}});
  const qi=$('#pq');if(qi)qi.oninput=e=>{pq=e.target.value;drawPlace();const n=$('#pq');n.focus();n.setSelectionRange(n.value.length,n.value.length)};
  const all=$('#pAll');if(all)all.onclick=()=>{const q=pq.trim(),list=unplaced(Y).filter(m=>!q||L(m).includes(q));const on=list.every(m=>pPicks.has(m.id));list.forEach(m=>on?pPicks.delete(m.id):pPicks.add(m.id));drawPlace()};
  const x=$('#pX');if(x)x.onclick=()=>{pPicks.clear();drawPlace()};
  const go=$('#pGo');if(go)go.onclick=()=>movePeople(Y,[...pPicks],$('#pTo').value);
  const out=$('#pOut');if(out)out.onclick=()=>movePeople(Y,[...pPicks],'');
  const xb=$('#pXlBtn');if(xb)xb.onclick=()=>{pXl=!pXl;pPlan=null;drawPlace()};
  const mb=$('#pMultiBtn');if(mb)mb.onclick=()=>{pMulti=!pMulti;if(!pMulti)pPicks.clear();drawPlace()};
  box.querySelectorAll('[data-pst]').forEach(b=>b.onclick=async()=>{if(await bulkStatus([...pPicks],b.dataset.pst,b)){pPicks.clear();drawPlace()}});
  bindPlaceXl(Y);
  const sv=$('#pgS');if(sv)sv.onclick=async()=>{const g=gs.find(x=>x.id===pEdit),name=$('#pgN').value.trim();if(!g)return;if(!name)return toast('목장 이름을 적어 주세요');
    sv.disabled=true;try{await store.setGroup(g.id,{...g,year:gYear(g),name});pEdit='';toast('저장했어요');drawPlace()}catch(e){toast(errMsg(e));sv.disabled=false}};
  const nw=$('#pNew');if(nw)nw.onclick=async()=>{const order=gs.reduce((a,g)=>Math.max(a,g.order||0),0)+1,id=Y+'_p'+Date.now().toString(36);
    nw.disabled=true;try{await store.setGroup(id,{id,year:Y,name:'새 목장',leader:'',members:[],order});pEdit=id;toast('목장을 만들었어요. 목장 이름(목자 이름)을 정해 주세요');drawPlace()}catch(e){toast(errMsg(e));nw.disabled=false}};
  const cp=$('#pCopy');if(cp)cp.onclick=async()=>{const prev=placeGroups(Y-1);
    if(!await askYesNo(`${Y-1}년 목장 ${prev.length}개를 ${Y}년으로 복사할까요?`,'이름·목자·명단이 그대로 복사돼요. 지난 연도 목장은 그대로 남아요'))return;
    if(placeGroups(Y).length){toast('이미 목장이 있어요');drawPlace();return}
    cp.disabled=true;try{for(const [i,g] of prev.entries()){const id=Y+'_g'+pad(i+1);
      await store.setGroup(id,{id,year:Y,name:g.name,leader:g.leader||'',members:(g.members||[]).map(m=>({...m})),order:g.order??(i+1)})}
      toast(`${Y}년 목장 ${prev.length}개를 만들었어요`);drawPlace()}catch(e){toast(errMsg(e));cp.disabled=false}}}
// 여러 사람을 그 해의 다른 목장으로(또는 미배정으로) 옮겨요. 원래 목장 명단에서 빼고, 새 목장 명단 끝에 넣어요(목장마다 한 번만 저장)
async function movePeople(Y,ids,toGid){const uniq=uniqueNames(members),gs=placeGroups(Y),to=gs.find(g=>g.id===toGid),set=new Set(ids);
  const ms=ids.map(id=>members.find(x=>x.id===id)).filter(Boolean);if(!ms.length)return;
  const next={};gs.forEach(g=>{next[g.id]=(g.members||[]).slice()});
  let moved=0;
  ms.forEach(m=>{if(to&&(next[to.id]||[]).some(x=>rosterMid(x,uniq)===m.id))return;
    gs.forEach(g=>{next[g.id]=next[g.id].filter(x=>rosterMid(x,uniq)!==m.id)});
    if(to)next[to.id].push({name:L(m),mid:m.id});moved++});
  if(!moved){toast('이미 그 목장이에요');return}
  try{for(const g of gs){if(JSON.stringify(next[g.id])!==JSON.stringify(g.members||[]))await store.setGroup(g.id,{...g,year:gYear(g),members:next[g.id]})}
    const nm=ms.length===1?L(ms[0]):ms.length+'명';
    toast(to?`${nm} → ${to.name}`:`${nm} ${ms.length===1?'님을 ':''}미배정으로 옮겼어요`);ids.forEach(id=>set.has(id)&&pPicks.delete(id));drawPlace()}catch(e){toast(errMsg(e))}}
/* 엑셀 표로 한 번에 편성: 엑셀에서 '목장'·'이름' 칸이 있는 표를 복사해 붙여 넣으면 그대로 편성해요.
   목장 칸이 비어 있는 줄은 위 줄 목장(병합 칸), '목자 명단'이 나오면 거기서 끝. 이름은 '나동명05'처럼 생년 두 자리도 돼요 */
function parseTsv(t){const rows=[];let row=[],cell='',q=false;t=String(t||'').replace(/\r\n?/g,'\n');
  for(let i=0;i<t.length;i++){const c=t[i];
    if(q){if(c==='"'){if(t[i+1]==='"'){cell+='"';i++}else q=false}else cell+=c;continue}
    if(c==='"'&&cell==='')q=true;else if(c==='\t'){row.push(cell);cell=''}else if(c==='\n'){row.push(cell);rows.push(row);row=[];cell=''}else cell+=c}
  if(cell!==''||row.length){row.push(cell);rows.push(row)}return rows}
function planFromTable(text,Y){const rows=parseTsv(text).map(r=>r.map(x=>String(x).trim()));if(!rows.length)return null;
  const norm=x=>x.replace(/\s/g,'');let gc=-1,nc=-1,start=0;
  rows.slice(0,5).some((r,i)=>{const a=r.map(norm),g=a.indexOf('목장'),n=a.indexOf('이름');if(g>=0&&n>=0){gc=g;nc=n;start=i+1;return true}return false});
  if(gc<0){gc=0;nc=1}
  const uniq=uniqueNames(members),gs=placeGroups(Y),out=[],byLabel={},miss=[],seen=new Set();let cur='';
  for(const r of rows.slice(start)){const gl=(r[gc]||'').split('\n')[0].trim();if(/목자\s*명단/.test(gl))break;if(gl)cur=gl;
    const n=cleanName(r[nc]||'');if(!cur||!n||n==='이름')continue;
    let e=byLabel[cur];if(!e){const g=gs.find(g=>g.name===cur||cleanName(g.name)===cur||groupLeader(g,uniq)===cur);
      e=byLabel[cur]={label:cur,gid:g?g.id:'',name:g?g.name:cur,leader:g?(g.leader||''):(uniq[cur]?cur:''),people:[],unknown:[]};out.push(e)}
    const id=uniq[n]||(candidates(n).length===1?candidates(n)[0].id:'');
    if(!id){e.unknown.push(n);miss.push(n);continue}
    if(seen.has(id))continue;seen.add(id);e.people.push(id)}
  return {groups:out,miss}}
function drawPlaceXl(Y,gs){const p=pPlan;const byId=Object.fromEntries(members.map(m=>[m.id,m]));
  return `<div class="panel" id="pXlBox"><h3 style="margin-top:0">엑셀 표로 한 번에 편성 · ${Y}년</h3>
    <p class="note">엑셀(또는 구글 시트)에서 <b>목장</b>·<b>이름</b> 칸이 있는 표를 통째로 복사해서 아래에 붙여 넣으세요. 목장 칸이 병합돼 있어도 괜찮아요. 표에 있는 사람은 그 목장으로 옮기고, 표에 없는 사람은 그대로 둬요.</p>
    <div class="field"><label for="pXlT">붙여 넣기</label><textarea id="pXlT" rows="5" placeholder="목장&#9;NO.&#9;이름&#10;소망길&#9;1&#9;가하늘"></textarea></div>
    <div class="actions"><button class="btn sm" id="pXlRead">표 읽기</button></div>
    ${p?`<div id="pXlPlan">${p.groups.map(e=>`<p><b>${esc(e.name)}</b>${e.gid?'':' <span class="badge mis">새 목장</span>'} <span class="note">${e.people.length}명</span><br>
      <span class="note">${esc(e.people.map(id=>L(byId[id])).join(', '))}</span>${e.unknown.length?`<br><span class="note warn">교인 명단에 없어서 이름만 넣어요: ${esc(e.unknown.join(', '))}</span>`:''}</p>`).join('')||'<p class="note">목장·이름을 찾지 못했어요. 표 머리글에 ‘목장’과 ‘이름’ 칸이 있는지 봐 주세요.</p>'}
      ${p.groups.length?'<div class="actions"><button class="btn" id="pXlGo">이대로 편성하기</button></div>':''}</div>`:''}</div>`}
function bindPlaceXl(Y){const rd=$('#pXlRead');if(!rd)return;
  rd.onclick=()=>{pPlan=planFromTable($('#pXlT').value,Y)||{groups:[],miss:[]};const t=$('#pXlT').value;drawPlace();$('#pXlT').value=t};
  const go=$('#pXlGo');if(go)go.onclick=async()=>{const p=pPlan;if(!p)return;
    if(!await askYesNo(`${Y}년 목장 ${p.groups.length}개를 표대로 편성할까요?`,'표에 있는 사람은 그 목장으로 옮기고, 표에 없는 사람·목장은 그대로 둬요'))return;
    go.disabled=true;
    try{const uniq=uniqueNames(members),gs=placeGroups(Y),moving=new Set(p.groups.flatMap(e=>e.people));let order=gs.reduce((a,g)=>Math.max(a,g.order||0),0);
      for(const g of gs){if(p.groups.some(e=>e.gid===g.id))continue;const keep=(g.members||[]).filter(x=>!moving.has(rosterMid(x,uniq)));
        if(keep.length!==(g.members||[]).length)await store.setGroup(g.id,{...g,year:gYear(g),members:keep})}
      for(const e of p.groups){const g=gs.find(x=>x.id===e.gid),id=g?g.id:Y+'_p'+Date.now().toString(36)+Math.random().toString(36).slice(2,5);
        const ms=[...e.people.map(pid=>{const m=members.find(x=>x.id===pid);return {name:L(m),mid:pid}}),...e.unknown.map(n=>({name:n}))];
        await store.setGroup(id,g?{...g,year:gYear(g),members:ms}:{id,year:Y,name:e.name,leader:'',members:ms,order:++order})}
      toast(`${p.groups.length}개 목장을 편성했어요`);pPlan=null;pXl=false;drawPlace()}catch(e){toast(errMsg(e));go.disabled=false}}}
const wRow=(m,on)=>`<div class="wr"><button class="wname" data-card="${esc(m.id)}"><b>${esc(L(m))}</b> <span class="note">${esc(mLabel(m))}${stOf(m)!=='active'?' · '+ST[stOf(m)]:''}</span></button>
  ${yearOpen(curYear())&&recOpen(date)?`<button class="btn sm ${on?'ghost':''}" data-chk="${esc(m.id)}" aria-pressed="${on}">${on?'✓ 출석 취소':'출석'}</button>`:on?'<span class="badge ok">출석</span>':''}</div>`;
function bindW(el){
  el.querySelectorAll('[data-chk]').forEach(b=>b.onclick=async()=>{const id=b.dataset.chk,m=members.find(x=>x.id===id),on=!!checked()[id];
    if(on&&!await askYesNo('정말 취소하시겠습니까?',`${m?L(m):(checked()[id]?.name||'')} 출석`))return;   // 잘못 누른 경우를 막아요
    b.disabled=true;
    try{on?await store.checkOut(date,id):await store.checkIn(date,id,m?L(m):'');toast(on?`${m?L(m):''} 출석 취소`:`${m?L(m):''} 출석`)}catch(e){toast(errMsg(e));b.disabled=false}});
  el.querySelectorAll('[data-card]').forEach(b=>b.onclick=()=>{wOpen=wOpen===b.dataset.card?'':b.dataset.card;drawWCard();if(wOpen)$('#wCard').scrollIntoView({block:'nearest',behavior:'smooth'})});
}
/* 네/아니오 확인 창: '네'를 눌렀을 때만 true. 기본 선택은 '아니오'(엔터를 눌러도 취소되지 않게) */
function askYesNo(q,sub){return new Promise(res=>{const d=document.createElement('div');d.className='cfm';
  d.innerHTML=`<div role="alertdialog" aria-modal="true" aria-labelledby="cfmQ"><p id="cfmQ">${esc(q)}</p>${sub?`<span class="note">${esc(sub)}</span>`:''}
    <div class="actions"><button class="btn danger" id="cfmY">네</button><button class="btn ghost" id="cfmN">아니오</button></div></div>`;
  const done=v=>{d.remove();document.removeEventListener('keydown',key);res(v)},key=e=>{if(e.key==='Escape')done(false)};
  d.querySelector('#cfmY').onclick=()=>done(true);d.querySelector('#cfmN').onclick=()=>done(false);
  d.onclick=e=>{if(e.target===d)done(false)};document.addEventListener('keydown',key);document.body.appendChild(d);d.querySelector('#cfmN').focus()})}
function drawWResults(){const el=$('#wRes');if(!el)return;const q=wq.trim();
  if(!q){el.innerHTML='';return}
  const hit=members.filter(m=>m.name.includes(q)).sort((a,b)=>a.name.localeCompare(b.name,'ko')).slice(0,30);
  el.innerHTML=hit.map(m=>wRow(m,!!checked()[m.id])).join('')||`<div class="empty">‘${esc(q)}’ 이름이 명단에 없어요. 처음 온 사람이면 ‘새가족 등록’을 눌러 주세요.</div>`;bindW(el)}
// 아직 출석 안 한 사람: 검색하지 않아도 바로 '출석'을 누를 수 있어요(재적·장기결석자, 가나다순). 검색 중에는 검색 결과만 보여요
function drawWTodo(){const el=$('#wTodo'),bx=$('#wTodoBox');if(!el)return;const c=checked();
  bx.hidden=!!wq.trim();if(bx.hidden){el.innerHTML='';return}
  const list=members.filter(m=>stOf(m)!=='left'&&!c[m.id]).sort((a,b)=>L(a).localeCompare(L(b),'ko'));
  $('#wTodoN').textContent=list.length+'명';
  const sc=el.scrollTop;el.innerHTML=list.map(m=>wRow(m,false)).join('')||'<div class="empty">모두 출석했어요.</div>';bindW(el);el.scrollTop=sc}
function drawWChecked(){const el=$('#wChk');if(!el)return;const c=checked();
  const list=Object.entries(c).map(([id,v])=>members.find(m=>m.id===id)||{id,name:v.name}).sort((a,b)=>String(c[a.id].at).localeCompare(String(c[b.id].at)));
  $('#wN')&&($('#wN').textContent=list.length);
  el.innerHTML=list.map(m=>wRow(m,true)).join('')||'<div class="empty">아직 체크한 사람이 없어요.</div>';bindW(el)}
function drawWCard(){drawCard($('#wCard'),wOpen,()=>{wOpen='';drawWCard()})}
function drawMCard(){drawCard($('#mCard'),mOpen,()=>{mOpen='';drawMCard()})}
// 교인 카드: 사진 · 연락처 · 상태 · 연도별 소속 (새가족팀만)
async function drawCard(el,id,close){if(!el)return;if(!id){el.innerHTML='';return}
  const m=members.find(x=>x.id===id);if(!m){el.innerHTML='';return}
  el.innerHTML=`<div class="panel card" role="dialog" aria-label="${esc(m.name)} 연락처"><p class="note">연락처 불러오는 중…</p></div>`;
  let c=cCache[id];if(!c){try{c=cCache[id]=(await store.getContact(id))||{}}catch(e){el.innerHTML=`<div class="panel card"><p>${esc(errMsg(e))}</p></div>`;return}}
  if(!el.isConnected||(el.id==='wCard'?wOpen:mOpen)!==id)return;
  const tel=String(c.phone||'').replace(/[^0-9+]/g,'');
  const hist=memberHistory(m);
  el.innerHTML=`<div class="panel card" role="dialog" aria-label="${esc(m.name)} 연락처">
    <div class="ghead"><h3 style="margin:0">${esc(L(m))} <span class="note">${esc(mLabel(m))}</span></h3><button class="btn ghost sm" data-cclose aria-label="닫기">닫기</button></div>
    <div class="photo" data-photo><div class="ph0">불러오는 중</div></div>
    <dl class="kv"><dt>상태</dt><dd>${esc(ST[stOf(m)])}</dd>
    <dt>전화</dt><dd>${c.phone?`<a href="tel:${esc(tel)}" class="tel">${esc(c.phone)}</a>`:'<span class="note">없음</span>'}</dd>
    <dt>주소</dt><dd>${esc(c.address||'')||'<span class="note">없음</span>'}</dd>
    <dt>생일</dt><dd>${esc(c.birth||'')||'<span class="note">없음</span>'}</dd>
    ${m.gender?`<dt>성별</dt><dd>${esc(m.gender)}</dd>`:''}
    ${m.firstVisit?`<dt>처음 온 날</dt><dd>${esc(m.firstVisit)}</dd>`:''}${m.registeredAt?`<dt>등록일</dt><dd>${esc(m.registeredAt)}</dd>`:''}
    ${c.memo?`<dt>메모</dt><dd>${esc(c.memo)}</dd>`:''}
    ${(()=>{const n=notes[id];if(!n)return '';return `${n.enlist&&milOk(id)?`<dt>군입대</dt><dd>${esc(n.enlist)}</dd>`:''}${n.discharge&&milOk(id)?`<dt>제대</dt><dd>${esc(n.discharge)}</dd>`:''}${n.married?`<dt>결혼</dt><dd>${esc(n.married)}</dd>`:''}${n.memo?`<dt>목자 메모</dt><dd style="white-space:pre-line">${esc(n.memo)}</dd>`:''}`})()}
    <dt>연도별 소속</dt><dd data-hist>${hist.length?hist.map(([y,g])=>`${y} ${esc(g)}`).join('<br>'):'<span class="note">목장 기록 없음</span>'}</dd></dl>
    <details><summary>연락처·상태 고치기</summary>
      <div class="field"><label for="cPhone">전화번호 (필수)</label><input id="cPhone" inputmode="tel" value="${esc(c.phone||'')}"></div>
      <div class="field"><label for="cAddr">주소</label><input id="cAddr" value="${esc(c.address||'')}"></div>
      <div class="field"><label for="cMemo">메모</label><textarea id="cMemo" rows="2">${esc(c.memo||'')}</textarea></div>
      <div class="field"><label for="cStatus">상태</label><select id="cStatus">${[['active','재적'],['break','장기결석자'],['left','졸업']].map(([v,t])=>`<option value="${v}" ${stOf(m)===v?'selected':''}>${t}</option>`).join('')}</select></div>
      <div class="actions"><button class="btn sm" id="cSave">저장</button><span class="note" id="cMsg"></span></div></details></div>`;
  el.querySelector('[data-cclose]').onclick=close;
  drawPhoto(el.querySelector('[data-photo]'),m);
  el.querySelector('#cSave').onclick=async()=>{const phone=fmtPhone(el.querySelector('#cPhone').value),msg=el.querySelector('#cMsg');if(!phone){msg.textContent='전화번호를 확인해 주세요';return}
    const nc={phone,address:el.querySelector('#cAddr').value.trim(),birth:c.birth||'',memo:el.querySelector('#cMemo').value.trim()},st=el.querySelector('#cStatus').value;
    const {id:_,...mm}=m;
    try{await store.setContact(id,nc);if(stOf(m)!==st)await store.setMember(id,{...mm,status:st});cCache[id]=nc;toast('저장했어요');drawCard(el,id,close)}catch(e){msg.textContent=errMsg(e)}};
  if(el.id==='mCard')el.scrollIntoView({block:'nearest'});
}
// 연도별 소속: 해마다 그 해 목장 명단(또는 목자)으로 찾아요. 지난해 목장은 그대로라 기록이 남아요
function memberHistory(m){const uniq=uniqueNames(members),out=[];
  [...new Set(groups.map(gYear))].sort().forEach(y=>{const gs=groups.filter(g=>gYear(g)===y&&!strayDefault(g));
    const g=gs.find(g=>(g.members||[]).some(x=>rosterMid(x,uniq)===m.id));
    const lg=!g&&gs.find(g=>{const ln=groupLeader(g,uniq);return ln&&uniq[ln]===m.id});
    if(g)out.push([y,g.name]);else if(lg)out.push([y,lg.name+' (목자)'])});
  return out}
// 사진: 새가족팀만 봐요. 작게 줄여서(긴 쪽 360px) 저장해요
async function drawPhoto(box,m){if(!box)return;let p=pCache[m.id];
  if(p===undefined){try{p=pCache[m.id]=(await store.getPhoto(m.id))||null}catch(e){box.innerHTML=`<span class="note">${esc(errMsg(e))}</span>`;return}}
  if(!box.isConnected)return;
  const src=p&&(p.data||p.url)||'',has=!!src;   // 앱에서 올린 사진 → 없으면 '메인' 시트 사진
  box.innerHTML=`${has?`<img src="${esc(src)}" alt="${esc(L(m))} 사진" referrerpolicy="no-referrer">`:'<div class="ph0">사진 없음</div>'}
    <div><label class="btn sm ghost" style="display:inline-flex">사진 ${has?'바꾸기':'올리기'}<input type="file" accept="image/*" data-pfile hidden></label>
    ${has?'<button class="btn sm ghost" data-pdel>사진 지우기</button>':''}</div>`;
  box.querySelector('[data-pfile]').onchange=async e=>{const f=e.target.files&&e.target.files[0];if(!f)return;
    const old=pCache[m.id];try{const data=await shrinkPhoto(f);const np={data,url:old?.url||'',updatedAt:new Date().toISOString()};pCache[m.id]=np;await store.setPhoto(m.id,np);toast('사진을 올렸어요');redrawPhoto(box,m)}
    catch(err){pCache[m.id]=old;redrawPhoto(box,m);toast(err&&err.code?errMsg(err):'사진을 읽지 못했어요. 다른 사진으로 해 주세요')}};
  const del=box.querySelector('[data-pdel]');
  if(del)del.onclick=async()=>{if(!await askYesNo('사진을 지울까요?',L(m)))return;
    const old=pCache[m.id];try{const np={data:'',url:'',updatedAt:new Date().toISOString()};pCache[m.id]=np;await store.setPhoto(m.id,np);toast('사진을 지웠어요');redrawPhoto(box,m)}catch(err){pCache[m.id]=old;redrawPhoto(box,m);toast(errMsg(err))}};
}
// 저장하는 동안 화면이 다시 그려졌으면(새 카드) 그 카드의 사진 칸을 다시 그려요
function redrawPhoto(box,m){const b=box.isConnected?box:document.querySelector(`#${box.closest('[id]')?.id||'mCard'} [data-photo]`)||document.querySelector('#mCard [data-photo],#wCard [data-photo]');if(b)drawPhoto(b,m)}
function shrinkPhoto(file){return new Promise((res,rej)=>{const r=new FileReader();r.onerror=rej;r.onload=()=>{const img=new Image();img.onerror=rej;
  img.onload=()=>{const k=Math.min(1,360/Math.max(img.width,img.height)),c=document.createElement('canvas');c.width=Math.max(1,Math.round(img.width*k));c.height=Math.max(1,Math.round(img.height*k));
    c.getContext('2d').drawImage(img,0,0,c.width,c.height);let q=.82,d=c.toDataURL('image/jpeg',q);while(d.length>150000&&q>.35){q-=.1;d=c.toDataURL('image/jpeg',q)}
    d.length>190000?rej(new Error('too big')):res(d)};img.src=r.result};r.readAsDataURL(file)})}
// 교적 목록: 상태 필터(재적·장기결석자·졸업·미배정) + 검색. 이름을 누르면 카드에서 상태를 바꿔요
function drawMembers(){const list=$('#mList');if(!list)return;
  const asg=yearAssign(),cnt={active:0,break:0,left:0,none:0};
  members.forEach(m=>{cnt[stOf(m)]++;if(stOf(m)!=='left'&&!asg[m.id])cnt.none++});
  $('#mFilt').innerHTML=[['active','재적'],['break','장기결석자'],['left','졸업'],['none',curYear()+' 목장 미배정']]
    .map(([k,t])=>`<button data-mf="${k}" aria-pressed="${mF===k}">${t} ${cnt[k]}</button>`).join('');
  $('#mFilt').querySelectorAll('[data-mf]').forEach(b=>b.onclick=()=>{mF=b.dataset.mf;drawMembers()});
  const q=mq.trim(),shown=members.filter(m=>mF==='none'?stOf(m)!=='left'&&!asg[m.id]:stOf(m)===mF).filter(m=>!q||m.name.includes(q))
    .sort((a,b)=>a.name.localeCompare(b.name,'ko')||(a.birthYear||0)-(b.birthYear||0));
  $('#mN').textContent=`${shown.length}명`;
  list.innerHTML=shown.map(m=>`<div class="wr">
    <button class="wname" data-mcard="${esc(m.id)}"><b>${esc(L(m))}</b> <span class="note">${m.birthYear?String(m.birthYear).slice(2)+'년생 · ':''}${esc(asg[m.id]||'목장 미배정')}</span></button>
    ${stOf(m)!=='active'?`<span class="badge st-${stOf(m)}">${ST[stOf(m)]}</span>`:''}</div>`).join('')||'<div class="empty">해당하는 사람이 없어요.</div>';
  list.querySelectorAll('[data-mcard]').forEach(b=>b.onclick=()=>{mOpen=mOpen===b.dataset.mcard?'':b.dataset.mcard;drawMCard()});
}
// 여러 명의 상태를 한꺼번에 (목장 배치의 '여러 명 선택'에서)
async function bulkStatus(ids,v,btn){const todo=ids.map(id=>members.find(m=>m.id===id)).filter(m=>m&&stOf(m)!==v);
  if(!todo.length){toast(`모두 이미 ‘${ST[v]}’이에요`);return false}
  if(!await askYesNo(`${todo.length}명을 ‘${ST[v]}’(으)로 바꿀까요?`,todo.slice(0,5).map(L).join(', ')+(todo.length>5?` 외 ${todo.length-5}명`:'')))return false;
  if(btn)btn.disabled=true;
  try{await store.setStatuses(todo.map(m=>{const {id,...mm}=m;return [id,{...mm,status:v}]}));toast(`${todo.length}명을 ‘${ST[v]}’(으)로 바꿨어요`);return true}
  catch(e){toast(errMsg(e));if(btn)btn.disabled=false;return false}}
function drawWReg(){const el=$('#wRegBox');if(!el)return;if(!wReg){el.innerHTML='';return}
  el.innerHTML=`<div class="panel"><h3 style="margin-top:0">새가족 등록</h3>
    <div class="grid2"><div class="field"><label for="rName">이름 (필수)</label><input id="rName" autocomplete="off"></div>
    <div class="field"><label for="rBirth">생년월일 (필수)</label><input type="date" id="rBirth" min="1950-01-01" max="${fmt(new Date())}"></div></div>
    <div class="field"><label for="rPhone">전화번호 (필수)</label><input id="rPhone" inputmode="tel" placeholder="010-0000-0000"></div>
    <div class="grid2"><div class="field"><label for="rFirst">처음 온 날</label><input type="date" id="rFirst" value="${date}" max="${today()}"></div>
    <div class="field"><label for="rReg">등록한 날</label><input type="date" id="rReg" value="${today()}" max="${today()}"></div></div>
    <div class="field"><label for="rAddr">주소</label><input id="rAddr"></div>
    <div class="field"><label for="rMemo">메모 (선택)</label><textarea id="rMemo" rows="2" placeholder="인도자, 관심사 등"></textarea></div>
    ${recOpen(date)?`<label class="note"><input type="checkbox" id="rChk" checked> ${date.replace(/-/g,'.')} 출석도 함께 체크</label>`:''}
    <div class="actions"><button class="btn" id="rSave">등록</button><button class="btn ghost" id="rCancel">취소</button><span class="note" id="rMsg"></span></div></div>`;
  $('#rCancel').onclick=()=>{wReg=false;drawWReg()};
  $('#rSave').onclick=async e=>{const name=$('#rName').value.trim(),birth=$('#rBirth').value,phone=fmtPhone($('#rPhone').value),msg=$('#rMsg');
    if(!name)return msg.textContent='이름을 적어 주세요';if(!birth)return msg.textContent='생년월일을 넣어 주세요';if(!phone)return msg.textContent='전화번호를 확인해 주세요 (숫자 10~11자리)';
    const id=memberIdFor(name,birth);
    if(members.some(m=>m.id===id)){msg.textContent='이미 등록된 사람이에요. 이름으로 검색해 주세요';wq=name;drawWResults();return}
    const first=$('#rFirst').value||date,reg=$('#rReg').value||today();
    if(first>today()||reg>today())return msg.textContent='처음 온 날·등록한 날은 오늘 이후로 할 수 없어요';
    if(first>reg)return msg.textContent='등록한 날은 처음 온 날과 같거나 그 뒤여야 해요';
    e.target.disabled=true;
    try{await store.addMember(id,{name,birthYear:Number(birth.slice(0,4)),hint:'새가족',status:'active',registeredAt:reg,firstVisit:first,isNew:true},
        {phone,address:$('#rAddr').value.trim(),birth,memo:$('#rMemo').value.trim()});
      if($('#rChk')?.checked&&recOpen(date))await store.checkIn(date,id,name);   // 한 달 지난 날짜엔 출석 체크 안 함
      const label=members.some(m=>m.name===name&&m.id!==id)?name+birth.slice(2,4):name;
      const sent=await alertNewcomer(label,reg);
      toast(`${label} 님을 등록했어요`+(sent===false?' · 회계팀 알림은 못 보냈어요(인터넷 확인)':sent?' · 회계팀에 알렸어요':''),3500);wReg=false;wq='';renderWelcome()}
    catch(err){msg.textContent=err?.code==='already-exists'?'이미 등록된 사람이에요':errMsg(err);e.target.disabled=false}};
}

/* ---------- 화면 전환 ---------- */
const typing=(sel='#v-check')=>{const f=document.activeElement;return f&&f.closest&&f.closest(sel)&&f.matches('input,textarea,select')};
function render(){
  const out=!role;
  $('.date').hidden=out;$('.tabs').hidden=out;$('#v-login').hidden=!out;
  $('#v-dashboard').hidden=out||view!=='dashboard';$('#v-check').hidden=out||view!=='check';$('#v-welcome').hidden=out||view!=='welcome';
  $('#tabWelcome').hidden=role!=='nf'&&role!=='edit';
  if(out){if(!$('#loginBody').innerHTML)renderLogin($('#loginBody'));return}
  document.querySelectorAll('.tabs a').forEach(a=>{if(a.dataset.v===view)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current')});
  if(view==='dashboard')renderDash();else if(view==='welcome')renderWelcome();else if(!typing())renderCheck();
  sheetBtn();
}
/* 구글 시트 버튼: 새가족팀만 열 수 있어요. 목자에게는 버튼만 보이고 링크 주소는 없어요(누르면 '접근권한이 없습니다.') */
function sheetBtn(){const a=$('#sheetLink');const ok=!!SHEET_URL&&role==='nf';a.hidden=!(ok||(!!SHEET_URL&&role==='edit'));
  if(ok)a.href=SHEET_URL;else a.removeAttribute('href')}
const route=()=>{view={'#check':'check','#welcome':'welcome'}[location.hash]||'dashboard';render()};
addEventListener('hashchange',route);

/* ---------- 데이터 연결 ---------- */
const netWarn=t=>{const w=$('#warn');if(DEMO)return;if(t){w.hidden=false;w.textContent=t}else if(w.dataset.net){w.hidden=true}w.dataset.net=t?'1':''};
function subWelcome(){unW&&unW();unW=null;welcome=null;if(!role)return;unW=store.onWelcome(date,w=>{welcome=w;render()},()=>{})}
function subAtt(){subWelcome();unAtt&&unAtt();unAtt=null;att={};if(!role)return;unAtt=store.onAtt(date,list=>{att={};list.forEach(x=>att[x.gid]=x);render()},()=>netWarn('연결이 끊겼어요. 새로고침해 주세요.'))}
let timer=null;
function subAll(){
  unG&&unG();unG=null;groups=[];loaded=false;serverOk=false;clearTimeout(timer);
  unM&&unM();unM=null;members=[];unN&&unN();unN=null;notes={};
  if(!role){subAtt();return}
  timer=setTimeout(()=>{if(!loaded)netWarn('데이터를 불러오지 못하고 있어요. 인터넷 연결을 확인해 주세요.')},10000);
  unG=store.onGroups((list,cache)=>{clearTimeout(timer);loaded=true;if(!cache)serverOk=true;groups=list;if(!cache)netWarn('');render()},
    ()=>{clearTimeout(timer);loaded=true;netWarn('연결이 끊겼어요. 새로고침해 주세요.');render()});
  subAtt();
  unM&&unM();unM=store.onMembers(list=>{members=list;render()},()=>{});
  unN=store.onNotes(o=>{notes=o;render()},()=>{});
}
store.onAuth(r=>{if(r===role&&unG)return;role=r;editing=false;draft=null;if(!r)$('#loginBody').innerHTML='';subAll();render()});
$('#logoutD').onclick=()=>store.logout();
$('#sheetLink').onclick=e=>{if(role!=='nf'){e.preventDefault();toast('접근권한이 없습니다.',3000)}};
route();
if('serviceWorker' in navigator&&location.protocol==='https:')navigator.serviceWorker.register('sw.js').catch(()=>{});
