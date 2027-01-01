// 시트에 실제로 쓰는 부분(writeSheet_, updateAttendanceSheet) 테스트
// 가짜 구글 시트(fake-sheets.mjs)로 병합·고정·연도별 시트가 끝까지 잘 되는지 확인해요. 이름은 가짜예요.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeSpreadsheet, makeAppsScriptGlobals } from './fake-sheets.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
// Apps Script 프로젝트에는 시트 스크립트 + report(앱의 report.js와 같은 내용) 두 파일이 함께 있어요
const code = fs.readFileSync(path.join(here, '..', 'report.js'), 'utf8') + '\n' + fs.readFileSync(path.join(here, '..', 'sheets', 'attendance-sheet.gs'), 'utf8');

const groups = [
  { id: 'g01', name: '가목장', order: 1, members: [{ name: '가목자' }, { name: '나하늘' }, { name: '다소망' }] },
  { id: 'g02', name: '라목장', order: 2, members: [{ name: '라은혜' }, { name: '마다온' }] },
];
const records = [
  { date: '2025-12-28', gid: 'g01', present: ['가목자'], worship: [], absent: ['나하늘', '다소망'], guests: [] },
  { date: '2026-11-15', gid: 'g01', present: ['가목자'], worship: ['나하늘'], absent: ['다소망'], guests: ['가짜손님'] },
  { date: '2026-11-22', gid: 'g02', present: ['라은혜'], worship: [], absent: ['마다온'], guests: [] },
];

function run(ss, recs = records, opt = {}) {
  const ctx = makeAppsScriptGlobals({ ss, groups: opt.groups || groups, records: recs, ...opt });
  vm.createContext(ctx);
  vm.runInContext(code, ctx);
  ctx.updateAttendanceSheet();
  return ctx;
}
const hasMerge = (sh, r, c, nr, nc) => sh.merges.some(m => m.r === r && m.c === c && m.nr === nr && m.nc === nc);

test('시트 쓰기: 같은 목장명은 A열에서 병합되고, 머리글 4줄이 고정된다', () => {
  const ss = makeSpreadsheet();
  run(ss);
  const sh = ss.getSheetByName('2026 출석현황');
  expect(sh.frozenRows).toBe(4);
  expect(sh.frozenCols).toBe(2);
  expect(hasMerge(sh, 5, 1, 3, 1)).toBe(true);    // 가목장 3명 (5~7번째 줄)
  expect(hasMerge(sh, 8, 1, 2, 1)).toBe(true);    // 라목장 2명 (8~9번째 줄)
  expect(hasMerge(sh, 3, 1, 2, 1)).toBe(true);    // '전체' (3~4번째 줄)
  expect(sh.value(3, 2)).toBe('총 참석');
  expect(sh.value(4, 2)).toBe('방문자 수');
});

test('시트 쓰기: 예전 고정 상태(3줄)가 남아 있어도 오류 없이 다시 그려진다 (회귀)', () => {
  const ss = makeSpreadsheet(['2026 출석현황']);
  ss.getSheetByName('2026 출석현황').frozenRows = 3;     // 지난 버전이 남긴 상태
  expect(() => run(ss)).not.toThrow();
  const sh = ss.getSheetByName('2026 출석현황');
  expect(hasMerge(sh, 5, 1, 3, 1)).toBe(true);
  expect(sh.frozenRows).toBe(4);
});

test('시트 쓰기: 두 번 연달아 업데이트해도 병합이 깨지지 않는다', () => {
  const ss = makeSpreadsheet();
  run(ss);
  expect(() => run(ss)).not.toThrow();
  const sh = ss.getSheetByName('2026 출석현황');
  expect(sh.merges.filter(m => m.c === 1 && m.r >= 5).length).toBe(2);
});

test('연도별 시트: 예전 "출석현황" 시트는 올해 시트로 이름이 바뀌고, 분기별통계 다음에 최신 연도부터', () => {
  const ss = makeSpreadsheet(['출석현황']);
  run(ss);
  expect(ss.sheets.map(s => s.name)).toEqual(['분기별통계', '새가족', '2026 출석현황', '2025 출석현황', '교적부', '연도별 소속', '2026 목장 편성']);
  expect(ss.getSheetByName('출석현황')).toBeNull();
  const y25 = ss.getSheetByName('2025 출석현황');
  expect(y25.value(1, 1)).toBe('2025년 청년부 출석');
  expect(y25.value(2, 3)).toBe('12/7');            // 2025년 12월 주일부터
});

test('시트 쓰기: 목장별 방문자 수 줄은 없다 (4번째 줄 합계만)', () => {
  const ss = makeSpreadsheet();
  run(ss);
  const sh = ss.getSheetByName('2026 출석현황');
  const names = [];
  for (let r = 5; r <= 9; r++) names.push(sh.value(r, 2));
  expect(names).toEqual(['가목자', '나하늘', '다소망', '라은혜', '마다온']);
  const col = [...Array(12).keys()].map(i => i + 1).find(c => sh.value(2, c) === '11/15');
  expect(sh.value(4, col)).toBe(1);               // 11/15 방문자 1명 (이름으로 적은 손님)
});

test('연도별 시트: 그 해 목장만 쓰고, 지난해 시트는 기록에 남은 목장 이름·명단 그대로', () => {
  const ss = makeSpreadsheet();
  const gs = [
    { id: 'g01', name: '가목장', order: 1, members: [{ name: '가목자' }, { name: '나하늘' }] },            // 2026 (연도 표시 없음)
    { id: '2027_g01', year: 2027, name: '가목장', order: 1, members: [{ name: '새목원' }] },               // 2027 새 목장 (같은 이름)
  ];
  const rs = [
    { date: '2026-11-22', gid: 'g01', groupName: '가목장', present: ['가목자'], worship: [], absent: ['나하늘'], guests: [] },
    { date: '2027-01-03', gid: '2027_g01', groupName: '가목장', present: ['새목원'], worship: [], absent: [], guests: [] },
  ];
  run(ss, rs, { groups: gs, now: '2027-01-05' });
  const names = (sh) => { const out = []; for (let r = 5; r < 20; r++) { const v = sh.value(r, 2); if (v) out.push(v); } return out; };
  expect(names(ss.getSheetByName('2026 출석현황'))).toEqual(['가목자', '나하늘']);   // 2027 명단이 섞이지 않음
  expect(names(ss.getSheetByName('2027 출석현황'))).toEqual(['새목원']);
});

test('Firebase 접속: 비밀번호 없이 스크립트 주인의 구글 로그인으로 읽는다', () => {
  const ss = makeSpreadsheet();
  const ctx = run(ss, records, { password: false });
  expect(ctx.calls.some(c => c.url.includes('signInWithPassword'))).toBe(false);
  expect(ctx.calls.every(c => c.auth === 'Bearer fake-oauth')).toBe(true);
  expect(ss.getSheetByName('2026 출석현황')).not.toBeNull();
});

test('Firebase 접속: 구글 로그인이 안 되면 예전 방식(보기 계정)으로 읽고, 둘 다 안 되면 분명한 오류', () => {
  const ss = makeSpreadsheet();
  const ctx = run(ss, records, { oauth: false });
  expect(ctx.calls.some(c => c.url.includes('signInWithPassword'))).toBe(true);
  expect(ss.getSheetByName('2026 출석현황')).not.toBeNull();
  expect(() => run(makeSpreadsheet(), records, { oauth: false, password: false })).toThrow(/Firebase에 접속하지 못했어요/);
});

/* ---------- 교인 명단 가져오기 (전체인원 탭 → 앱) ---------- */
const HEAD = ['번호', '반', '이름', '출결번호', '생년월일', '학교', '학년', '어머니전화', '아버지전화', '학생전화', '입금명', '수강료', '납부일', '주소', '메모', '등록일'];
const row = (n, name, birth, hint, phone, addr = '', memo = '', reg = '2025-01-05 14:31:05') => [n, '청년부', name, '', birth, hint, '', '', '', phone, '', '0', '1', addr, memo, reg];
const roster = [HEAD,
  row(1, '가하늘', '1996-07-07', '가목장', '1012345678'),
  row(2, '나소망', '2006-08-08', '목자', '1098765432', '가짜동 1번지', '가짜 메모'),
  row(3, '다은혜', '2001-02-02', '새가족팀', '1011112222'),
  row(4, '다은혜', '2005-05-05', '라목장', '1033334444'),      // 동명이인: 생일이 달라서 따로
  row(5, '', '', '', ''),                                          // 빈 줄은 건너뜀
];

test('명단 가져오기: 전화번호 앞 0 복원·하이픈, 동명이인은 생일로 구분, 빈 줄 건너뜀', () => {
  const ctx = makeAppsScriptGlobals({ ss: makeSpreadsheet() });
  vm.createContext(ctx); vm.runInContext(code, ctx);
  const docs = JSON.parse(JSON.stringify(ctx.rosterToDocs(roster)));
  expect(docs.map(d => d.id)).toEqual(['m_19960707_가하늘', 'm_20060808_나소망', 'm_20010202_다은혜', 'm_20050505_다은혜']);
  expect(docs[0].contact.phone).toBe('010-1234-5678');
  expect(docs[0].member).toEqual({ name: '가하늘', status: 'active', hint: '가목장', registeredAt: '2025-01-05', birthYear: 1996 });
  expect(docs[1].contact).toEqual({ phone: '010-9876-5432', address: '가짜동 1번지', birth: '2006-08-08', memo: '가짜 메모' });
  // 모두가 보는 교인 명단(member)에는 전화번호·주소·생일이 없다
  docs.forEach(d => expect(Object.keys(d.member).sort()).toEqual(['birthYear', 'hint', 'name', 'registeredAt', 'status']));
});

test('명단 가져오기: 이미 앱에 있는 사람은 건드리지 않고(여러 번 눌러도 중복 없음), 연락처는 따로 저장', () => {
  const ss = makeSpreadsheet(['전체인원'], { '전체인원': roster });
  const ctx = makeAppsScriptGlobals({ ss, collections: { members: [{ id: 'm_19960707_가하늘', name: '가하늘' }] } });
  vm.createContext(ctx); vm.runInContext(code, ctx);
  const msg = ctx.importRoster();
  expect(msg).toContain('새로 3명');
  const writes = ctx.commits.flatMap(c => c.writes);
  const paths = writes.map(w => w.update.name.split('/documents/')[1]);
  expect(paths.filter(p => p.startsWith('members/')).length).toBe(3);
  expect(paths.filter(p => p.startsWith('contacts/')).length).toBe(3);
  expect(paths).not.toContain('members/m_19960707_가하늘');
  // 교인 문서는 '없을 때만 만들기' 조건이 붙어서, 앱에서 고친 내용을 덮어쓰지 않는다
  writes.filter(w => w.update.name.includes('/members/')).forEach(w => expect(w.currentDocument).toEqual({ exists: false }));
  expect(writes.find(w => w.update.name.endsWith('contacts/m_20060808_나소망')).update.fields.phone).toEqual({ stringValue: '010-9876-5432' });
});

test('명단 가져오기: 스크립트 주인의 구글 로그인이 아니면(보기 계정) 하지 않는다', () => {
  const ss = makeSpreadsheet(['전체인원'], { '전체인원': roster });
  const ctx = makeAppsScriptGlobals({ ss, oauth: false });
  vm.createContext(ctx); vm.runInContext(code, ctx);
  expect(() => ctx.importRoster()).toThrow(/구글 로그인으로만/);
  expect(ctx.commits.length).toBe(0);
});

/* ---------- 분기별 통계 탭 ---------- */
test('분기별통계 탭: 언제나 맨 앞 탭이고, 분기마다 한 줄(최신 분기부터), 연도별 목장 출석률 표', () => {
  const ss = makeSpreadsheet(['전체인원', '분기별통계']);
  const gs = [{ id: 'g01', name: '가목장', order: 1, members: [{ name: '가목자' }, { name: '나하늘' }] }];
  const rs = [
    { date: '2026-09-27', gid: 'g01', groupName: '가목장', present: ['가목자'], worship: [], absent: ['나하늘'], guests: [] },
    { date: '2026-11-15', gid: 'g01', groupName: '가목장', present: ['가목자'], worship: ['나하늘'], absent: [], guests: ['가짜손님'] },
  ];
  run(ss, rs, { groups: gs });
  expect(ss.sheets.map(x => x.name)).toEqual(['분기별통계', '새가족', '2026 출석현황', '전체인원', '교적부', '연도별 소속', '2026 목장 편성']);
  const sh = ss.sheets[0];
  const row = (r) => Array.from({ length: 13 }, (_, c) => sh.value(r, c + 1));
  expect(row(3)[0]).toBe('분기');
  expect(row(4).slice(0, 4)).toEqual(['2026년 4분기', '10/01 ~ 12/31', 1, 2]);   // 공식 출석 2명
  expect(row(4)[7]).toBe(1);                                                    // 방문자 합계
  expect(row(5).slice(0, 4)).toEqual(['2026년 3분기', '07/01 ~ 09/30', 1, 1]);
  expect(sh.value(7, 1)).toBe('2026년 목장별 출석률(%)');
  expect([sh.value(8, 1), sh.value(8, 4), sh.value(8, 5)]).toEqual(['가목장', 50, 100]);  // 3분기 50%, 4분기 100%
  expect(sh.frozenRows).toBe(3);
});

/* ---------- 새가족 탭 · 알림 메일 ---------- */
const NEW = [
  { id: 'm_20030405_신소망', name: '신소망', isNew: true, status: 'active', firstVisit: '2026-11-15', registeredAt: '2026-11-22' },
  { id: 'm_20010101_오래된', name: '오래된', status: 'active' },                                    // 가져온 기존 교인(새가족 아님)
];
const NEW_CONTACTS = [{ id: 'm_20030405_신소망', phone: '010-5555-6666', address: '가짜구 가짜로 2', birth: '2003-04-05', memo: '가짜 메모' }];
const runNC = (ss, opt = {}) => run(ss, opt.records || [], { groups: [], collections: { members: opt.members || NEW, contacts: NEW_CONTACTS, welcome: opt.welcome || [] }, password: false, ...opt });

test('새가족 탭: 두 번째 탭, 앱에서 등록한 새가족만 인적사항·출석 횟수와 함께 (전화번호는 글자 그대로)', () => {
  const ss = makeSpreadsheet();
  runNC(ss, { welcome: [{ date: '2026-11-15', checked: { m_20030405_신소망: { name: '신소망' } } }, { date: '2026-11-22', checked: { m_20030405_신소망: { name: '신소망' } } }],
    records: [{ date: '2026-11-22', gid: 'g01', present: ['신소망'], worship: [], absent: [], ids: { 신소망: 'm_20030405_신소망' } }] });
  expect(ss.sheets[1].name).toBe('새가족');
  const sh = ss.sheets[1];
  const row = (r) => Array.from({ length: 9 }, (_, c) => sh.value(r, c + 1));
  expect(row(2)).toEqual(['등록한 날', '처음 온 날', '이름', '생년월일', '전화번호', '주소', '메모', '상태', '출석 횟수']);
  expect(row(3)).toEqual(['2026-11-22', '2026-11-15', '신소망', '2003-04-05', '010-5555-6666', '가짜구 가짜로 2', '가짜 메모', '재적', 2]);  // 같은 날 두 번 체크돼도 1번
  expect(sh.value(4, 3)).toBeUndefined();                                                     // 기존 교인은 안 나옴
});

test('새가족 탭: 보기 계정(예전 방식)으로 접속하면 연락처를 못 읽으니 새가족 탭은 건드리지 않는다', () => {
  const ss = makeSpreadsheet();
  run(ss, [], { groups: [], collections: { members: NEW, contacts: NEW_CONTACTS }, oauth: false });
  expect(ss.getSheetByName('새가족')).toBeNull();
});

/* ---------- 주일 출석 미제출 알림 ---------- */
const G2 = [{ id: 'g01', name: '가목장', leader: '가목자', order: 1 }, { id: 'g02', name: '나목장', leader: '나목자', order: 2 },
  { id: '2025_g09', year: 2025, name: '옛목장', order: 9 }];
function ctxFor(opt) { const c = makeAppsScriptGlobals({ ss: makeSpreadsheet(), groups: G2, password: false, ...opt }); vm.createContext(c); vm.runInContext(code, c); return c; }

test('미제출 알림: 일요일에 아직 안 낸 올해 목장만 목자들에게 (메일·푸시)', () => {
  const props = { REMIND_EMAILS: 'mokja@fake.test', REMIND_PUSH: 'fake-mokja-topic' };
  const c = ctxFor({ now: '2026-11-22', props, records: [{ date: '2026-11-22', gid: 'g01' }, { date: '2026-11-15', gid: 'g02' }] });
  expect(c.remindUnsubmitted()).toBe('sent 1');
  expect(c.mails[0].subject).toBe('[청년부] 출석체크 미제출 1개 목장');
  expect(c.mails[0].body).toMatch(/^출석체크 후 제출버튼까지 눌러주세요!/);
  expect(c.mails[0].body).toContain('나목장(나목자)');
  expect(c.mails[0].body).not.toContain('가목장');
  expect(c.pushes[0].topic).toBe('fake-mokja-topic');
});

test('미제출 알림: 모두 냈거나 일요일이 아니면 보내지 않는다', () => {
  const props = { REMIND_EMAILS: 'mokja@fake.test' };
  let c = ctxFor({ now: '2026-11-22', props, records: [{ date: '2026-11-22', gid: 'g01' }, { date: '2026-11-22', gid: 'g02' }] });
  expect(c.remindUnsubmitted()).toBe('all-done');
  c = ctxFor({ now: '2026-11-23', props, records: [] });
  expect(c.remindUnsubmitted()).toBe('not-sunday');
  expect(c.mails.length).toBe(0);
});

test('주일 알림 켜기: 일요일 15:30 미제출·불일치, 17:30 불일치 한 번 더 (한국 시간) 예약, 여러 번 눌러도 하나씩', () => {
  const c = ctxFor({});
  c.turnOnSundayReminder(); c.turnOnSundayReminder();
  expect(c.triggers.length).toBe(3);
  expect(c.triggers[2].fn).toBe('remindBirthdays');
  expect(c.triggers[2].spec).toEqual([['timeBased'], ['everyDays', 1], ['atHour', 19], ['inTimezone', 'Asia/Seoul']]);
  expect(c.triggers[0].fn).toBe('remindUnsubmitted');
  expect(c.triggers[0].spec).toEqual([['timeBased'], ['onWeekDay', 'SUNDAY'], ['atHour', 15], ['nearMinute', 30], ['inTimezone', 'Asia/Seoul']]);
  expect(c.triggers[1].fn).toBe('remindMismatch');
  expect(c.triggers[1].spec).toEqual([['timeBased'], ['onWeekDay', 'SUNDAY'], ['atHour', 17], ['nearMinute', 30], ['inTimezone', 'Asia/Seoul']]);
});

/* ---------- 출결버스 출석 가져오기 ---------- */
const CB_HEAD = ['번호', '이름', '출', '결'].concat(Array.from({ length: 31 }, (_, i) => String(i + 1))).concat(['총시간']);
const cbRow = (no, name, days) => [no, name, '', ''].concat(Array.from({ length: 31 }, (_, i) => (days.includes(i + 1) ? '등(13:56)하(미등록)' : '-'))).concat(['']);
const CB = [['2026-11'], CB_HEAD,
  cbRow('1', '가하늘', [1, 5, 8]),        // 5일은 목요일 → 안 가져옴
  cbRow('2', '다은혜', [15]),
  cbRow('3', '다은혜', [22]),              // 동명이인: 번호로 구분
  cbRow('4', '모르는사람', [22]),
  cbRow('5', '안온사람', []),
];
const ROSTER = [HEAD, row(1, '가하늘', '1996-07-07', '', '1012345678'), row(2, '다은혜', '2001-02-02', '', '1011112222'), row(3, '다은혜', '2005-05-05', '', '1033334444')];
const CB_MEMBERS = [{ id: 'm_19960707_가하늘', name: '가하늘' }, { id: 'm_20010202_다은혜', name: '다은혜' }, { id: 'm_20050505_다은혜', name: '다은혜' }];

test('출결버스 표 → 주일별 출석: 주일만, 동명이인은 번호로, 못 찾은 사람은 따로', () => {
  const c = ctxFor({});
  const r = JSON.parse(JSON.stringify(c.checkbusToWelcome(CB, '2026-11', c.rosterIdsByNo(ROSTER), {})));
  expect(r.byDate).toEqual({ '2026-11-01': { m_19960707_가하늘: '가하늘' }, '2026-11-08': { m_19960707_가하늘: '가하늘' },
    '2026-11-15': { m_20010202_다은혜: '다은혜' }, '2026-11-22': { m_20050505_다은혜: '다은혜' }, '2026-11-29': {} });
  expect(r.unmatched).toEqual(['모르는사람']);
  expect(() => c.checkbusToWelcome(CB, '', {}, {})).toThrow(/연월/);
});

test('출결버스 가져오기: 새가족팀 출석에 더하고(기존 체크 유지), 다시 해도 중복 없음, 시트도 업데이트', () => {
  const ss = makeSpreadsheet(['전체인원', '출결버스 가져오기'], { '전체인원': ROSTER, '출결버스 가져오기': CB });
  const c = makeAppsScriptGlobals({ ss, password: false, collections: { members: CB_MEMBERS,
    welcome: [{ id: '2026-11-22', date: '2026-11-22', checked: { m_새가족: { name: '새가족', at: 'x' } } }] } });
  vm.createContext(c); vm.runInContext(code, c);
  const msg = c.importCheckbus();
  expect(msg).toContain('출석 4건');
  expect(msg).toContain('모르는사람');
  const w = c.commits[0].writes;
  expect(w.map(x => x.update.name.split('/').pop()).sort()).toEqual(['2026-11-01', '2026-11-08', '2026-11-15', '2026-11-22']);
  const d22 = w.find(x => x.update.name.endsWith('2026-11-22')).update.fields.checked.mapValue.fields;
  expect(Object.keys(d22).sort()).toEqual(['m_20050505_다은혜', 'm_새가족']);              // 기존 체크 유지
  expect(d22.m_20050505_다은혜.mapValue.fields.name).toEqual({ stringValue: '다은혜' });     // (테스트 명단엔 출생연도가 없어 그대로)
  expect(ss.getSheetByName('분기별통계')).not.toBeNull();                                    // 가져온 뒤 시트 업데이트
});

test('출결버스 가져오기: 스크립트 주인의 구글 로그인이 아니면 하지 않는다', () => {
  const ss = makeSpreadsheet(['전체인원', '출결버스 가져오기'], { '전체인원': ROSTER, '출결버스 가져오기': CB });
  const c = makeAppsScriptGlobals({ ss, oauth: false });
  vm.createContext(c); vm.runInContext(code, c);
  expect(() => c.importCheckbus()).toThrow(/구글 로그인으로만/);
});

test('동명이인 표시: 시트 새가족 탭에 생년 두 자리 (예: 나동명05)', () => {
  const ms = [{ id: 'm_a', name: '나동명', birthYear: 2001, isNew: true, registeredAt: '2026-11-20' },
    { id: 'm_b', name: '나동명', birthYear: 2005, isNew: true, registeredAt: '2026-11-21' }];
  const ss = makeSpreadsheet();
  runNC(ss, { members: ms });
  const sh = ss.getSheetByName('새가족');
  expect([sh.value(3, 3), sh.value(4, 3)]).toEqual(['나동명05', '나동명01']);
});

test('새가족 알림 채널: 시트 스크립트가 회계팀 채널 이름을 Firebase config/notify 에 넣어 둔다 (앱이 읽어서 바로 보냄)', () => {
  const ctx = runNC(makeSpreadsheet(), { props: { NEWCOMER_PUSH: 'fake-acct-topic' } });
  const c = ctx.calls.find(x => x.url.endsWith('/documents/config/notify'));
  expect(c.method).toBe('patch');
  expect(ctx.pushes.length).toBe(0);                                             // 시트 스크립트는 새가족 알림을 직접 안 보냄
});

test('분기별통계 그래프: 최신 분기의 주별 출석 추이(선)와 목장별 출석률(막대, 60% 미만은 빨간 계열), 업데이트해도 그래프는 2개만', () => {
  const ss = makeSpreadsheet();
  const gs = [{ id: 'g01', name: '가목장', order: 1, members: [{ name: '가' }, { name: '나' }] }, { id: 'g02', name: '나목장', order: 2, members: [{ name: '다' }, { name: '라' }, { name: '마' }] }];
  const rs = [
    { date: '2026-11-15', gid: 'g01', present: ['가', '나'], worship: [], absent: [], guests: [] },
    { date: '2026-11-15', gid: 'g02', present: ['다'], worship: [], absent: ['라', '마'], guests: [] },
    { date: '2026-11-22', gid: 'g01', present: ['가'], worship: ['나'], absent: [], guests: [] },
  ];
  run(ss, rs, { groups: gs });
  run(ss, rs, { groups: gs });                                                   // 두 번 업데이트해도
  const sh = ss.getSheetByName('분기별통계');
  expect(sh.charts.length).toBe(2);
  const [line, bar] = sh.charts;
  expect(line.type).toBe('LINE');
  expect(line.opts.title).toBe('2026년 4분기 주별 출석 추이');
  expect(line.pos).toEqual([3, 15]);
  expect(bar.type).toBe('BAR');
  expect(bar.opts.isStacked).toBe(true);
  const col = (c, r0, n) => Array.from({ length: n }, (_, i) => sh.value(r0 + i, c));
  expect(col(24, 2, 2)).toEqual(['11/15', '11/22']);                              // 주일
  expect(col(25, 2, 2)).toEqual([3, 2]);                                         // 공식 출석
  expect(col(26, 2, 2)).toEqual([3, 1]);                                         // 목장모임(O)
  expect(col(28, 2, 2)).toEqual(['가목장', '나목장']);                            // 출석률 높은 순
  expect([sh.value(2, 29), sh.value(2, 30)]).toEqual([100, '']);                  // 100% → 파란 막대
  expect([sh.value(3, 29), sh.value(3, 30)]).toEqual(['', 33]);                   // 33% → 빨간 막대
});

test('푸시: ntfy가 429(너무 많음)면 쉬었다가 4번까지, 그래도 막히면 ntfy 메일 주소(ntfy-채널@ntfy.sh)로 보낸다', () => {
  const props = { NEWCOMER_PUSH: 'fake-topic', REMIND_PUSH: 'fake-topic2' };
  let c = ctxFor({ props });
  c.ntfy429 = 2;
  expect(c.testAlerts()).toBe('회계팀 1곳, 목자 1곳으로 보냈어요.');
  expect(c.ntfyCalls).toBe(4);                                                  // 429, 429, 성공 + 두 번째 성공
  expect(c.pushes[0].message).toMatch(/^기쁜 소식! 새가족이 등록했습니다. 헌금봉투를 새로 만들어주세요!/);
  expect(c.pushes[1].message).toMatch(/^출석체크 후 제출버튼까지 눌러주세요!/);
  c = ctxFor({ props });
  c.ntfy429 = 100;                                                              // 계속 막힘
  expect(c.testAlerts()).toBe('회계팀 1곳, 목자 1곳으로 보냈어요.');
  expect(c.mails.map(m => m.to)).toEqual(['ntfy-fake-topic@ntfy.sh', 'ntfy-fake-topic2@ntfy.sh']);
  c = ctxFor({ props, mailFail: true });
  c.ntfy429 = 100;
  expect(c.testAlerts()).toContain('실패가 있어요');                            // 둘 다 안 되면 실패로 알림
});

test('출석현황 탭: 현장 출석(새가족팀·출결버스)은 "출", 목자 O·△가 먼저, 목장 없는 출석자는 "기타" 줄, 총 참석은 합집합', () => {
  const ss = makeSpreadsheet();
  const gs = [{ id: 'g01', name: '가목장', order: 1, members: [{ name: '가목자', mid: 'm1' }, { name: '나하늘', mid: 'm2' }, { name: '다소망' }] }];
  const rs = [{ date: '2026-11-22', gid: 'g01', groupName: '가목장', present: ['가목자'], worship: [], absent: ['나하늘', '다소망'], guests: [] }];
  const wel = [{ id: '2026-11-15', date: '2026-11-15', checked: { m1: { name: '가목자' }, m3: { name: '다소망' }, m9: { name: '라목장없음' } } },
    { id: '2026-11-22', date: '2026-11-22', checked: { m1: { name: '가목자' }, m2: { name: '나하늘' } } }];
  const ms = [{ id: 'm1', name: '가목자' }, { id: 'm2', name: '나하늘' }, { id: 'm3', name: '다소망' }, { id: 'm9', name: '라목장없음' }];
  run(ss, rs, { groups: gs, collections: { welcome: wel, members: ms } });
  const sh = ss.getSheetByName('2026 출석현황');
  const head = Array.from({ length: 8 }, (_, c) => sh.value(2, c + 1));
  const c15 = head.indexOf('11/15') + 1, c22 = head.indexOf('11/22') + 1;
  const at = (r, c) => sh.value(r, c);
  const rowOf = (n) => { for (let r = 5; r < 20; r++) if (sh.value(r, 2) === n) return r; return -1; };
  expect([at(rowOf('가목자'), c15), at(rowOf('가목자'), c22)]).toEqual(['출', 'O']);     // 목자 기록 없던 주는 '출', 있으면 O
  expect(at(rowOf('나하늘'), c22)).toBe('출');                                            // 목자 X여도 현장 출석이면 '출'
  expect([at(rowOf('다소망'), c15), at(rowOf('다소망'), c22)]).toEqual(['출', 'X']);      // 하나뿐인 이름은 자동 연결
  expect(sh.value(rowOf('라목장없음'), 1)).toBe('기타');
  expect([at(3, c15), at(3, c22)]).toEqual([3, 2]);                                       // 총 참석 = 합집합
});

test('출석현황 탭: 목장 열 "기타"에 출석 기록이 없어도 어느 목장에도 없는 교인이 모두 들어간다 (떠남 제외, 동명이인은 생년, 지난 연도 표는 그대로)', () => {
  const ss = makeSpreadsheet();
  const gs = [{ id: 'g01', name: '가목장', order: 1, members: [{ name: '가목자', mid: 'm1' }, { name: '나하늘' }] },
    { id: '2025_g01', year: 2025, name: '옛목장', order: 1, members: [{ name: '옛목원', mid: 'm8' }] }];
  const rs = [{ date: '2026-11-22', gid: 'g01', groupName: '가목장', present: ['가목자'], worship: [], absent: ['나하늘'], guests: [] },
    { date: '2025-12-28', gid: '2025_g01', groupName: '옛목장', present: ['옛목원'], worship: [], absent: [], guests: [] }];
  const wel = [{ id: '2026-11-22', date: '2026-11-22', checked: { m9: { name: '사출석' } } }];
  const ms = [{ id: 'm1', name: '가목자' }, { id: 'm2', name: '나하늘' }, { id: 'm9', name: '사출석' },
    { id: 'm3', name: '하기록없음' }, { id: 'm4', name: '마쉬는중', status: 'break' }, { id: 'm5', name: '바떠남', status: 'left' },
    { id: 'm6', name: '나동명', birthYear: 2001 }, { id: 'm7', name: '나동명', birthYear: 2005 }, { id: 'm8', name: '옛목원' }];
  run(ss, rs, { groups: gs, collections: { welcome: wel, members: ms } });
  const sh = ss.getSheetByName('2026 출석현황');
  const rows = []; for (let r = 5; r < 30; r++) if (sh.value(r, 2)) rows.push([sh.value(r, 1), sh.value(r, 2)]);
  const etc = rows.filter(r => r[0] === '기타').map(r => r[1]);
  expect(etc).toEqual(['나동명01', '나동명05', '마쉬는중', '사출석', '옛목원', '하기록없음']);   // 가나다순, 2026 목장에 없는 사람 모두
  expect(etc).not.toContain('바떠남');                                                // 떠난 사람은 빼요
  expect(rows.filter(r => r[1] === '가목자' || r[1] === '나하늘').map(r => r[0])).toEqual(['가목장', '가목장']);   // 목장에 있는 사람은 '기타'에 또 안 나옴
  expect(rows.map(r => r[0])).not.toContain('목장 미배정');
  const old = ss.getSheetByName('2025 출석현황');                                    // 지난 연도 표에는 명단 전체를 넣지 않아요
  const oldNames = []; for (let r = 5; r < 30; r++) if (old.value(r, 2)) oldNames.push(old.value(r, 2));
  expect(oldNames).toEqual(['옛목원']);
});

/* ---------- 알림 채널 (목장 1~15번 + 새가족팀, '알림 채널' 탭) ---------- */
const MG = [{ id: 'g01', name: '가목장', leader: '가목자', order: 1 }, { id: 'g02', name: '나 목장', leader: '나목자', order: 2 },
  { id: 'g03', name: '다목장', leader: '다목자', order: 3 }, { id: '2025_g09', year: 2025, name: '옛목장', order: 9 }];
const mokRows = (sh) => [...Array(15).keys()].map(i => [1, 2, 3, 4, 5].map(c => sh.value(3 + i, c)));

test('목자 알림 채널 만들기: 1~15번 채널이 생기고, 처음엔 올해 목장 이름이 순서대로 채워진다', () => {
  const c = ctxFor({ groups: MG, props: {} });
  expect(c.setupMokjaAlerts()).toBe(15);
  const topics = JSON.parse(c.props.MOKJA_TOPICS);
  expect(topics.length).toBe(15);
  expect(new Set(topics).size).toBe(15);                                    // 번호마다 다른 채널
  topics.forEach((t, i) => expect(t).toMatch(new RegExp('^gangseo-mokja' + (i + 1) + '-[0-9a-z]{12}$')));
  const sh = c.SpreadsheetApp.getActive().getSheetByName('알림 채널');
  const rows = mokRows(sh);
  expect(rows[0]).toEqual([1, '가목장', '연결됨 · 목자 가목자', topics[0], 'https://ntfy.sh/' + topics[0]]);
  expect(rows[1].slice(0, 3)).toEqual([2, '나 목장', '연결됨 · 목자 나목자']);
  expect(rows[3].slice(0, 3)).toEqual([4, '', '']);                         // 빈 번호
  expect(rows.map(r => r[1])).not.toContain('옛목장');                       // 지난해 목장은 안 들어감
  expect(sh.value(20, 1)).toBe('2026년 목장이 모두 번호에 연결됐어요');
});

test('목자 알림 채널: 다시 눌러도 이미 있는 채널은 절대 안 바뀌고(목자 링크 유지), 직접 적은 목장 이름도 지워지지 않는다', () => {
  const c = ctxFor({ groups: MG, props: {} });
  c.setupMokjaAlerts();
  const before = c.props.MOKJA_TOPICS;
  const sh = c.SpreadsheetApp.getActive().getSheetByName('알림 채널');
  sh.getRange(3, 2).setValue('다목장');                                      // 1번에 다목장을 직접 적음
  sh.getRange(5, 2).setValue('없는목장');
  c.setupMokjaAlerts();
  expect(c.props.MOKJA_TOPICS).toBe(before);
  const rows = mokRows(c.SpreadsheetApp.getActive().getSheetByName('알림 채널'));
  expect(rows[0].slice(1, 3)).toEqual(['다목장', '연결됨 · 목자 다목자']);
  expect(rows[2].slice(1, 3)).toEqual(['없는목장', '앱에 이 이름의 2026년 목장이 없어요']);
  expect(c.SpreadsheetApp.getActive().getSheetByName('알림 채널').value(20, 1)).toBe('번호가 없는 2026년 목장: 가목장');
});

test('미제출 알림: 안 낸 목장의 번호 채널로만 가고, 낸 목장·연결 안 된 목장 채널에는 안 간다. 관리자 요약에 [알림 채널 없음] 표시', () => {
  const props = { REMIND_PUSH: 'fake-admin-topic' };
  const c = ctxFor({ groups: MG, props, now: '2026-11-22', records: [{ date: '2026-11-22', gid: 'g01' }] });
  c.setupMokjaAlerts();
  const topics = JSON.parse(c.props.MOKJA_TOPICS);
  const sh = c.SpreadsheetApp.getActive().getSheetByName('알림 채널');
  sh.getRange(5, 2).setValue('');                                            // 다목장(3번) 연결을 지움
  expect(c.remindUnsubmitted()).toBe('sent 2');
  const to = c.pushes.map(p => p.topic);
  expect(to).toEqual([topics[1], 'fake-admin-topic']);                        // 나목장 채널 + 관리자 요약만
  expect(to).not.toContain(topics[0]);                                       // 낸 가목장에는 안 감
  expect(c.pushes[0].title).toBe('[청년부] 나 목장 출석 미제출');
  expect(c.pushes[0].message).toMatch(/^출석체크 후 제출버튼까지 눌러주세요!/);
  expect(c.pushes[0].message).toContain('11/22 주일 나 목장');
  expect(c.pushes[1].message).toContain('다목장(다목자) [알림 채널 없음]');
  expect(c.pushes[1].message).not.toContain('가목장');
});

test('미제출 알림: 목자 알림 탭이 없으면 예전처럼 관리자 채널로만 보낸다', () => {
  const c = ctxFor({ groups: MG, props: { REMIND_PUSH: 'fake-admin-topic' }, now: '2026-11-22', records: [] });
  expect(c.remindUnsubmitted()).toBe('sent 3');
  expect(c.pushes.map(p => p.topic)).toEqual(['fake-admin-topic']);
});

test('목자 알림 시험: 고른 번호 채널 하나에만, 잘못된 번호·채널 없음은 안내', () => {
  const c = ctxFor({ groups: MG, props: {} });
  expect(c.sendMokjaTest_(3)).toContain('채널이 아직 없어요');
  c.setupMokjaAlerts();
  const topics = JSON.parse(c.props.MOKJA_TOPICS);
  expect(c.sendMokjaTest_(16)).toBe('1~15 사이 번호를 적어 주세요.');
  expect(c.sendMokjaTest_(0)).toBe('1~15 사이 번호를 적어 주세요.');
  expect(c.sendMokjaTest_(3)).toBe('3번 채널로 시험 알림을 보냈어요.');
  expect(c.pushes.map(p => p.topic)).toEqual([topics[2]]);
});

test('1시간 업데이트: 목자 알림 탭이 있으면 연결 상태만 새로 확인하고, 없으면 만들지 않는다', () => {
  const ss = makeSpreadsheet();
  run(ss);
  expect(ss.getSheetByName('알림 채널')).toBeNull();
  const c = run(ss, records, { props: {} });
  c.setupMokjaAlerts();
  const topics = c.props.MOKJA_TOPICS;
  ss.getSheetByName('알림 채널').getRange(4, 2).setValue('없는목장');
  c.updateAttendanceSheet();
  expect(ss.getSheetByName('알림 채널').value(4, 3)).toBe('앱에 이 이름의 2026년 목장이 없어요');
  expect(c.props.MOKJA_TOPICS).toBe(topics);
  expect(ss.sheets.slice(0, 3).map(s => s.name)).toEqual(['분기별통계', '새가족', '2026 출석현황']);   // 탭 순서 그대로
});

test('알림 채널 탭: 예전 "목자 알림" 탭은 이름만 "알림 채널"로 바뀌고 B열(목장 이름)은 그대로, 새가족팀 채널 줄이 생긴다', () => {
  const ss = makeSpreadsheet(['목자 알림']);
  const old = ss.getSheetByName('목자 알림');
  old.getRange(3, 1, 2, 2).setValues([[1, '나 목장'], [2, '가목장']]);
  const c = makeAppsScriptGlobals({ ss, groups: MG, password: false, props: {} }); vm.createContext(c); vm.runInContext(code, c);
  c.setupMokjaAlerts();
  expect(ss.getSheetByName('목자 알림')).toBeNull();
  const sh = ss.getSheetByName('알림 채널');
  expect(sh).toBe(old);
  expect([sh.value(3, 2), sh.value(4, 2)]).toEqual(['나 목장', '가목장']);
  const nf = c.props.NF_TOPIC;
  expect(nf).toMatch(/^gangseo-nf-[0-9a-z]{12}$/);
  expect([1, 2, 3, 4, 5].map(k => sh.value(18, k))).toEqual(['새가족팀', '새가족팀', '목자 체크 ↔ 새가족팀 체크 불일치 요약', nf, 'https://ntfy.sh/' + nf]);
  c.setupMokjaAlerts();
  expect(c.props.NF_TOPIC).toBe(nf);                                         // 다시 눌러도 그대로
  expect(c.sendNfTest_()).toBe('새가족팀 채널로 시험 알림을 보냈어요.');
  expect(c.pushes.at(-1).topic).toBe(nf);
});

/* 불일치 알림: 가목장(목자가 낸 기록) vs 새가족팀 체크 */
const MM = [{ id: 'a', name: '가하늘', birthYear: 1996 }, { id: 'b', name: '나목원', birthYear: 1999 }, { id: 'c', name: '다은혜', birthYear: 2005 }, { id: 'd', name: '라목원', birthYear: 2000 }];
const MG2 = [{ id: 'g01', name: '가목장', leader: '가목자', order: 1, members: [{ name: '가하늘', mid: 'a' }, { name: '나목원', mid: 'b' }, { name: '다은혜', mid: 'c' }] },
  { id: 'g02', name: '라목장', leader: '라목자', order: 2, members: [{ name: '라목원', mid: 'd' }] }];
const REC2 = [{ date: '2026-11-22', gid: 'g01', present: ['가하늘', '나목원'], worship: [], absent: ['다은혜'], ids: { 가하늘: 'a', 나목원: 'b', 다은혜: 'c' } },
  { date: '2026-11-22', gid: 'g02', present: ['라목원'], worship: [], absent: [], ids: { 라목원: 'd' } }];
function mmCtx(checked) {
  const c = ctxFor({ groups: MG2, records: REC2, now: '2026-11-22', props: { REMIND_PUSH: 'fake-admin-topic' },
    collections: { members: MM, welcome: checked ? [{ id: '2026-11-22', date: '2026-11-22', checked }] : [] } });
  c.setupMokjaAlerts();
  c.pushes.length = 0;
  return c;
}

test('불일치 알림: 다른 목장의 목자 채널과 새가족팀 채널로 "000목장 (이름) 출석체크 확인 후 다시 반영해주세요." (양쪽 누락 모두)', () => {
  const c = mmCtx({ a: { name: '가하늘' }, c: { name: '다은혜' }, d: { name: '라목원' } });
  const topics = JSON.parse(c.props.MOKJA_TOPICS), nf = c.props.NF_TOPIC;
  expect(c.remindMismatch()).toBe('mismatch 2');
  expect(c.pushes.map(p => p.topic)).toEqual([topics[0], nf]);                // 가목장 채널 + 새가족팀 (라목장·관리자 채널엔 안 감)
  expect(c.pushes[0].title).toBe('[청년부] 출석체크 확인 요청');
  expect(c.pushes[0].message.split('\n')[0]).toBe('가목장 (다은혜, 나목원) 출석체크 확인 후 다시 반영해주세요.');
  expect(c.pushes[1].message.split('\n')[0]).toBe('가목장 (다은혜, 나목원) 출석체크 확인 후 다시 반영해주세요.');
  expect(c.pushes.map(p => p.message).join(' ')).not.toMatch(/010-|주소/);      // 연락처는 알림에 없음
});

test('불일치 알림: 목장 이름이 "목장"으로 안 끝나면 붙여 주고(소망길 → 소망길목장), 목장마다 한 줄씩 새가족팀에', () => {
  const G = [{ ...MG2[0], name: '소망길' }, { ...MG2[1], name: '은혜길', members: [{ name: '라목원', mid: 'd' }] }];
  const recs = [REC2[0], { ...REC2[1], present: [], absent: ['라목원'] }];
  const c = ctxFor({ groups: G, records: recs, now: '2026-11-22', props: {},
    collections: { members: MM, welcome: [{ id: '2026-11-22', date: '2026-11-22', checked: { a: { name: '가하늘' }, b: { name: '나목원' }, d: { name: '라목원' } } }] } });
  c.setupMokjaAlerts(); c.pushes.length = 0;
  expect(c.remindMismatch()).toBe('mismatch 1');
  expect(c.pushes[0].message.split('\n')[0]).toBe('은혜길목장 (라목원) 출석체크 확인 후 다시 반영해주세요.');
  const c2 = mmCtx({ a: { name: '가하늘' }, c: { name: '다은혜' } });
  c2.SpreadsheetApp.getActive();
  expect(c2.remindMismatch()).toBe('mismatch 3');                                // 가목장 2 + 라목장 1(새가족팀 쪽 누락)
  const nfMsg = c2.pushes.find(p => p.topic === c2.props.NF_TOPIC).message.split('\n');
  expect(nfMsg.slice(0, 2)).toEqual(['가목장 (다은혜, 나목원) 출석체크 확인 후 다시 반영해주세요.', '라목장 (라목원) 출석체크 확인 후 다시 반영해주세요.']);
});

test('불일치 알림: 15:30(미제출 알림과 함께)에 한 번, 17:30에 한 번 더 같은 문장으로. 고쳐서 맞으면 17:30엔 안 간다', () => {
  const c = mmCtx({ a: { name: '가하늘' }, c: { name: '다은혜' }, d: { name: '라목원' } });
  const topics = JSON.parse(c.props.MOKJA_TOPICS), nf = c.props.NF_TOPIC;
  expect(c.remindUnsubmitted()).toBe('all-done');                              // 미제출은 없음
  expect(c.pushes.map(p => p.topic)).toEqual([topics[0], nf]);
  expect(c.pushes[0].message.split('\n')[0]).toBe('가목장 (다은혜, 나목원) 출석체크 확인 후 다시 반영해주세요.');
  c.pushes.length = 0;
  expect(c.remindMismatch()).toBe('mismatch 2');                                // 17:30 한 번 더
  expect(c.pushes.map(p => p.topic)).toEqual([topics[0], nf]);
  const ok = mmCtx({ a: { name: '가하늘' }, b: { name: '나목원' }, d: { name: '라목원' } });   // 그새 맞춰졌으면
  expect(ok.remindMismatch()).toBe('match');
  expect(ok.pushes.length).toBe(0);
});

test('불일치 알림: 새가족팀이 그날 아무도 체크 안 했거나 양쪽이 같거나 일요일이 아니면 보내지 않는다', () => {
  let c = mmCtx(null);
  expect(c.remindMismatch()).toBe('no-checks');
  c = mmCtx({ a: { name: '가하늘' }, b: { name: '나목원' }, d: { name: '라목원' } });
  expect(c.remindMismatch()).toBe('match');
  expect(c.pushes.length).toBe(0);
  c = ctxFor({ now: '2026-11-23' });
  expect(c.remindMismatch()).toBe('not-sunday');
});

test('실수로 생긴 빈 "1목장"~"13목장"은 시트·알림 채널·미제출 알림에서 빠진다 (예전 2026 목장이 있을 때)', () => {
  const stray = []; for (let i = 1; i <= 13; i++) stray.push({ id: '2026_g' + String(i).padStart(2, '0'), year: 2026, name: i + '목장', leader: '', members: [], order: i });
  const keep = { id: '2026_g14', year: 2026, name: '14목장', leader: '새목자', members: [], order: 14 };   // 목자가 있으면 진짜 목장
  const c = ctxFor({ groups: [...MG, ...stray, keep], props: { REMIND_PUSH: 'fake-admin-topic' }, now: '2026-11-22', records: [] });
  c.setupMokjaAlerts();
  const names = [...Array(15).keys()].map(i => c.SpreadsheetApp.getActive().getSheetByName('알림 채널').value(3 + i, 2)).filter(Boolean);
  expect(names).toEqual(['가목장', '나 목장', '다목장', '14목장']);
  expect(c.remindUnsubmitted()).toBe('sent 4');
  expect(c.pushes.at(-1).message).not.toMatch(/(^|[ ,])1목장/);
});

/* ---------- 교적부 · 연도별 소속 탭 (앱 수정 → 시트) ---------- */
test('교적부 탭: 재적 → 장기결석자 순(졸업은 "졸업생" 탭에 따로라 빼요), 올해 목장(목자 표시·미배정), 연락처까지. 연도별 소속 탭: 해마다 그 해 목장', () => {
  const ss = makeSpreadsheet();
  const ms = [{ id: 'a', name: '가하늘', birthYear: 1996, registeredAt: '2025-03-02' }, { id: 'b', name: '나쉼표', status: 'break' },
    { id: 'c', name: '다졸업', status: 'left' }, { id: 'd', name: '라목자' }, { id: 'e', name: '마미배정' },
    { id: 'f', name: '나동명', birthYear: 2001 }, { id: 'g', name: '나동명', birthYear: 2005 }];
  const gs = [{ id: '2025_g01', year: 2025, name: '소망길', order: 1, members: [{ name: '가하늘', mid: 'a' }, { name: '다졸업', mid: 'c' }] },
    { id: 'g01', name: '은혜길', leader: '라목자', order: 1, members: [{ name: '가하늘', mid: 'a' }, { name: '나동명05' }] }];
  const cs = [{ id: 'a', phone: '010-1111-2222', address: '가짜시 1', birth: '1996-07-07', memo: '가짜 메모' }];
  run(ss, [], { groups: gs, collections: { members: ms, contacts: cs, welcome: [] }, password: false });
  const r = ss.getSheetByName('교적부');
  const row = (n) => Array.from({ length: 8 }, (_, c) => r.value(n, c + 1));
  expect(row(2)).toEqual(['이름', '생년월일', '상태', '2026 목장', '전화번호', '주소', '등록일', '메모']);
  expect(row(3)).toEqual(['가하늘', '1996-07-07', '재적', '은혜길', '010-1111-2222', '가짜시 1', '2025-03-02', '가짜 메모']);
  const body = []; for (let n = 3; n < 12; n++) if (r.value(n, 1)) body.push([r.value(n, 1), r.value(n, 3), r.value(n, 4)]);
  expect(body).toEqual([['가하늘', '재적', '은혜길'], ['나동명01', '재적', '미배정'], ['나동명05', '재적', '은혜길'], ['라목자', '재적', '은혜길(목자)'],
    ['마미배정', '재적', '미배정'], ['나쉼표', '장기결석자', '미배정']]);
  const h = ss.getSheetByName('연도별 소속');
  expect([1, 2, 3, 4].map(c => h.value(2, c))).toEqual(['이름', '상태', '2025', '2026']);
  const hrow = (name) => { for (let n = 3; n < 12; n++) if (h.value(n, 1) === name) return [3, 4].map(c => h.value(n, c)); };
  expect(hrow('가하늘')).toEqual(['소망길', '은혜길']);                     // 2025 소망길 → 2026 은혜길, 지난해는 그대로
  expect(hrow('다졸업')).toBeUndefined();                                    // 졸업한 사람은 연도별 소속에도 없어요
  expect(ss.sheets.slice(0, 3).map(s => s.name)).toEqual(['분기별통계', '새가족', '2026 출석현황']);   // 앞쪽 탭 순서는 그대로
});

/* ---------- 월말 생일자 알림 ---------- */
const BM = [{ id: 'a', name: '가하늘' }, { id: 'b', name: '나목원' }, { id: 'c', name: '다쉼표', status: 'break' }, { id: 'd', name: '라목자' }, { id: 'e', name: '마미배정' }, { id: 'f', name: '바이월' }];
const BC = [{ id: 'a', birth: '1996-01-15' }, { id: 'b', birth: '1999-01-03' }, { id: 'c', birth: '2000-01-09' }, { id: 'd', birth: '1995-01-20' }, { id: 'e', birth: '2002-01-28' }, { id: 'f', birth: '2001-02-02' }];
const BG = [{ id: 'g01', name: '가목장', order: 1, members: [{ name: '가하늘', mid: 'a' }, { name: '나목원', mid: 'b' }] }, { id: 'g02', name: '라목장', leader: '라목자', order: 2, members: [] }];
function bCtx(now) {
  const c = ctxFor({ groups: BG, now, props: {}, collections: { members: BM, contacts: BC } });
  c.setupMokjaAlerts(); c.pushes.length = 0;
  return c;
}
test('월말 생일자: 12/31 저녁에 다음 달(1월) 생일자를 목장마다 그 목장 채널로, 전체는 새가족팀 채널로 (재적만, 날짜순)', () => {
  const c = bCtx('2026-12-31');
  const topics = JSON.parse(c.props.MOKJA_TOPICS), nf = c.props.NF_TOPIC;
  expect(c.remindBirthdays('2026-12-31')).toBe('sent 4');
  expect(c.pushes.map(p => p.topic)).toEqual([topics[0], topics[1], nf]);
  expect(c.pushes[0].title).toBe('[청년부] 1월 생일자 (가목장)');
  expect(c.pushes[0].message).toBe('1월 생일자예요: 1/3 나목원, 1/15 가하늘\n케이크 준비 부탁드려요!');
  expect(c.pushes[1].message).toContain('1/20 라목자');                                // 목자 생일은 자기 목장으로
  expect(c.pushes[2].title).toBe('[청년부] 1월 생일자 4명 · 케이크 2곳');
  expect(c.pushes[2].message).toBe('가목장: 1/3 나목원, 1/15 가하늘\n라목장: 1/20 라목자\n목장 미배정: 1/28 마미배정');
  expect(c.pushes.map(p => p.message).join(' ')).not.toContain('다쉼표');            // 장기결석자는 빼요
});
test('월말 생일자: 말일이 아니면 아무것도 안 보내고, 미리 보내기는 새가족팀 채널로만', () => {
  const c = bCtx('2026-12-30');
  expect(c.remindBirthdays('2026-12-30')).toBe('not-month-end');
  expect(c.pushes.length).toBe(0);
  c.remindBirthdays('2027-01-15', true);                                                  // 미리 보내기: 2월 생일자
  expect(c.pushes.map(p => p.topic)).toEqual([c.props.NF_TOPIC]);
  expect(c.pushes[0].title).toBe('[청년부] 2월 생일자 1명 · 케이크 0곳 (미리 보기)');
});

/* ---------- 4주 연속 결석 → 목자 알림 (주일 17:30) ---------- */
test('4주 연속 결석: 그 목장 목자 채널로 "아래 양식대로 장기결석 사유를 ‘메모’란에 적어주세요." + 이름별 양식', () => {
  const D = ['2026-11-01', '2026-11-08', '2026-11-15', '2026-11-22'];
  const ids = { 가목자: 'a', 나하늘: 'b' };
  const recs = D.map(d => ({ date: d, gid: 'g01', present: ['가목자'], worship: [], absent: ['나하늘'], ids }));
  const G = [{ id: 'g01', name: '소망길', leader: '가목자', order: 1, members: [{ name: '가목자', mid: 'a' }, { name: '나하늘', mid: 'b' }] }];
  const c = ctxFor({ groups: G, records: recs, now: '2026-11-22', props: {}, collections: { members: [{ id: 'a', name: '가목자' }, { id: 'b', name: '나하늘' }], welcome: [], notes: [] } });
  c.setupMokjaAlerts(); c.pushes.length = 0;
  const topics = JSON.parse(c.props.MOKJA_TOPICS);
  c.remindMismatch();
  const p = c.pushes.find(x => x.title.includes('4주 연속 결석'));
  expect(p.topic).toBe(topics[0]);
  expect(p.title).toBe('[청년부] 소망길 목장 4주 연속 결석 1명');
  expect(p.message.split('\n').slice(0, 2)).toEqual(['아래 양식대로 장기결석 사유를 ‘메모’란에 적어주세요.', '나하늘 장기결석 사유: ~~~~~~']);
});

test('교적부 탭: 목원 정보(군입대·제대·결혼·목자 메모)도 함께', () => {
  const ss = makeSpreadsheet();
  run(ss, [], { groups: [], collections: { members: [{ id: 'a', name: '가하늘' }], contacts: [], welcome: [], notes: [{ id: 'a', enlist: '2026-03-02', discharge: '2027-09-01', married: '', memo: '가하늘 장기결석 사유: 군 복무' }] }, password: false });
  const r = ss.getSheetByName('교적부');
  expect([9, 10, 11, 12].map(c => r.value(2, c))).toEqual(['군입대', '제대', '결혼', '목자 메모']);
  expect([9, 10, 11, 12].map(c => r.value(3, c))).toEqual(['2026-03-02', '2027-09-01', '', '가하늘 장기결석 사유: 군 복무']);
});

test('목자는 출석현황 "기타" 줄에 넣지 않고(교적부에만), "메인" 탭이 있으면 언제나 맨 앞', () => {
  const ss = makeSpreadsheet(['분기별통계', '메인']);
  const gs = [{ id: 'g01', name: '소망길', leader: '소망길', order: 1, members: [{ name: '가하늘', mid: 'a' }] }];
  const ms = [{ id: 'l', name: '소망길' }, { id: 'a', name: '가하늘' }, { id: 'x', name: '나미배정' }];
  const wel = [{ id: '2026-11-22', date: '2026-11-22', checked: { l: { name: '소망길' }, x: { name: '나미배정' } } }];
  run(ss, [], { groups: gs, collections: { members: ms, welcome: wel, contacts: [] }, password: false });
  const sh = ss.getSheetByName('2026 출석현황');
  const etc = []; for (let r = 5; r < 20; r++) if (sh.value(r, 1) === '기타') etc.push(sh.value(r, 2));
  expect(etc).toEqual(['나미배정']);
  expect(ss.sheets.slice(0, 4).map(s => s.name)).toEqual(['메인', '분기별통계', '새가족', '2026 출석현황']);
  const book = ss.getSheetByName('교적부'); const names = []; for (let r = 3; r < 8; r++) if (book.value(r, 1)) names.push(book.value(r, 1));
  expect(names).toContain('소망길');
});

/* ---------- '메인' ↔ 앱 교인 명단 동기화 ---------- */
const MAIN_HEAD = ['', '생년월일', '성별', '연락처', '주소', '직업', '세례 유무', '세례일자', '교회명/집례목사', '등록일', '사진', '가족관계', '비고'];
const mainRow = (name, birth, phone, addr, reg = '') => [name, birth, '', phone, addr, '', '', '', '', reg, '', '', ''];
function mainCtx(rows, members, contacts, props = {}) {
  const ss = makeSpreadsheet(['메인'], { '메인': [MAIN_HEAD, ...rows] });
  const c = makeAppsScriptGlobals({ ss, groups: [], collections: { members, contacts, welcome: [], photos: [] }, props });
  vm.createContext(c); vm.runInContext(code, c);
  return { c, ss };
}
const writesOf = (c) => c.commits.flatMap(x => x.writes).map(w => [w.update.name.split('/documents/')[1], w.update.fields]);

test('메인 동기화: 메인에만 있는 사람은 앱에 추가(재적), 같은 사람(이름+생년월일)은 그대로, 메인이 첫 번째 탭', () => {
  const { c, ss } = mainCtx([mainRow('가하늘', '1996-07-07', '01011112222', '가짜시 1'), mainRow('나새로', '2001-03-04', '01033334444', '가짜시 2', '2026-04-12')],
    [{ id: 'm_19960707_가하늘', name: '가하늘', birthYear: 1996 }], [{ id: 'm_19960707_가하늘', phone: '010-1111-2222', address: '가짜시 1', birth: '1996-07-07' }]);
  c.updateAttendanceSheet();
  const w = writesOf(c);
  expect(w.filter(([p]) => p.startsWith('members/')).map(([p]) => p)).toEqual(['members/m_20010304_나새로']);
  const nm = w.find(([p]) => p === 'members/m_20010304_나새로')[1];
  expect(nm.status).toEqual({ stringValue: 'active' });
  expect(nm.registeredAt).toEqual({ stringValue: '2026-04-12' });
  expect(w.find(([p]) => p === 'contacts/m_20010304_나새로')[1].phone).toEqual({ stringValue: '010-3333-4444' });
  expect(w.some(([p]) => p === 'contacts/m_19960707_가하늘')).toBe(false);          // 같으면 안 건드려요
  expect(ss.sheets[0].name).toBe('메인');
});

test('메인 동기화: 연락처·주소는 시트에서 바뀌면 시트 → 앱, 앱에서만 바뀌면 앱 → 시트(앞의 0 유지)', () => {
  const id = 'm_19960707_가하늘', mem = [{ id, name: '가하늘', birthYear: 1996 }];
  // 1번째: 처음엔 메인이 기준
  let r = mainCtx([mainRow('가하늘', '1996-07-07', '01011112222', '가짜시 1')], mem, [{ id, phone: '010-9999-0000', address: '가짜시 1', birth: '1996-07-07' }]);
  r.c.updateAttendanceSheet();
  expect(writesOf(r.c).find(([p]) => p === 'contacts/' + id)[1].phone).toEqual({ stringValue: '010-1111-2222' });
  const props = r.c.props;
  // 2번째: 앱에서 주소만 바꿈 → 시트 주소 칸에 적어요
  r = mainCtx([mainRow('가하늘', '1996-07-07', '01011112222', '가짜시 1')], mem, [{ id, phone: '010-1111-2222', address: '새주소 5', birth: '1996-07-07' }], props);
  r.c.updateAttendanceSheet();
  expect(r.ss.getSheetByName('메인').value(2, 5)).toBe('새주소 5');
  expect(writesOf(r.c).some(([p]) => p === 'contacts/' + id)).toBe(false);
  // 3번째: 시트에서 전화번호를 바꿈 → 앱으로
  r = mainCtx([mainRow('가하늘', '1996-07-07', '01055556666', '새주소 5')], mem, [{ id, phone: '010-1111-2222', address: '새주소 5', birth: '1996-07-07' }], r.c.props);
  r.c.updateAttendanceSheet();
  expect(writesOf(r.c).find(([p]) => p === 'contacts/' + id)[1].phone).toEqual({ stringValue: '010-5555-6666' });
  // 4번째: 앱에서 전화번호 바꿈 → 시트엔 '01077778888 (글자로)
  r = mainCtx([mainRow('가하늘', '1996-07-07', '01055556666', '새주소 5')], mem, [{ id, phone: '010-7777-8888', address: '새주소 5', birth: '1996-07-07' }], r.c.props);
  r.c.updateAttendanceSheet();
  expect(r.ss.getSheetByName('메인').value(2, 4)).toBe("'01077778888");
});

test('메인 동기화: 앱에서 새가족 등록한 사람은 메인 맨 아래에 한 줄 추가(비고 "앱에서 등록"), 기존 교인은 안 붙여요', () => {
  const { c, ss } = mainCtx([mainRow('가하늘', '1996-07-07', '01011112222', '가짜시 1')],
    [{ id: 'm_19960707_가하늘', name: '가하늘' }, { id: 'm_20030405_신소망', name: '신소망', isNew: true, registeredAt: '2026-12-27', status: 'active' }, { id: 'm_20010101_오래된', name: '오래된' }],
    [{ id: 'm_20030405_신소망', phone: '010-5555-6666', address: '가짜구 2', birth: '2003-04-05', memo: '친구 소개' }]);
  c.updateAttendanceSheet();
  const sh = ss.getSheetByName('메인');
  expect([1, 2, 4, 5, 10, 13].map(k => sh.value(3, k))).toEqual(['신소망', '2003-04-05', "'01055556666", '가짜구 2', '2026-12-27', '앱에서 등록 · 친구 소개']);
  expect(sh.value(4, 1)).toBeUndefined();                                          // 오래된(새가족 아님)은 안 붙여요
});

test('메인 동기화: 메인 사진 칸의 그림을 원래 크기로 내려받아 앱에 그림 그대로 저장(만료되는 주소는 안 써요), 큰 사진은 조각으로 나눠서, 아주 큰 사진만 주소로. 앱에서 올린 사진·이미 받은 사진은 그대로', () => {
  const a = 'm_19960707_가하늘', b = 'm_20010101_나사진', d = 'm_20020101_다받음', e = 'm_20030101_라큰사진', g = 'm_20040101_마아주큰';
  const rows = [mainRow('가하늘', '1996-07-07', '01011112222', '가짜시 1'), mainRow('나사진', '2001-01-01', '', ''), mainRow('다받음', '2002-01-01', '', ''), mainRow('라큰사진', '2003-01-01', '', ''), mainRow('마아주큰', '2004-01-01', '', '')];
  const ss = makeSpreadsheet(['메인'], { '메인': [MAIN_HEAD, ...rows] });
  const sh = ss.getSheetByName('메인');
  [2, 3, 4].forEach(r => sh.getRange(r, 11).setValue({ getContentUrl: () => 'https://docs.google.com/sheets-images/fake-photo-' + r }));
  sh.getRange(5, 11).setValue({ getContentUrl: () => 'https://docs.google.com/sheets-images/huge-5' });
  sh.getRange(6, 11).setValue({ getContentUrl: () => 'https://docs.google.com/sheets-images/giant-6' });
  const ms = [{ id: a, name: '가하늘' }, { id: b, name: '나사진' }, { id: d, name: '다받음' }, { id: e, name: '라큰사진' }, { id: g, name: '마아주큰' }];
  const cs = [{ id: a, phone: '010-1111-2222', address: '가짜시 1', birth: '1996-07-07' }, { id: b, birth: '2001-01-01' }, { id: d, birth: '2002-01-01' }, { id: e, birth: '2003-01-01' }, { id: g, birth: '2004-01-01' }];
  const photos = [{ id: a, data: 'data:image/jpeg;base64,AAAA' }, { id: d, data: 'data:image/jpeg;base64,BBBB', main: true, updatedAt: '2026-11-01' }];
  const c = makeAppsScriptGlobals({ ss, groups: [], collections: { members: ms, contacts: cs, welcome: [], photos } });
  vm.createContext(c); vm.runInContext(code, c);
  c.updateAttendanceSheet();
  const pw = allWrites(c).filter(x => x.update && x.update.name.includes('/photos/'));
  expect(pw.map(x => x.update.name.split('/photos/')[1])).toEqual([b, e + '__p1', e + '__p2', e, g]);   // 앱 사진(가하늘)·이미 받은 사진(다받음)은 그대로
  expect(pw[0].update.fields.data).toEqual({ stringValue: 'data:image/jpeg;base64,AQID' });
  expect(pw[0].update.fields.url).toEqual({ stringValue: '' });
  const whole = 'data:image/jpeg;base64,' + Buffer.from(new Array(700000).fill(65)).toString('base64');
  expect(pw[1].update.fields.data.stringValue + pw[2].update.fields.data.stringValue).toBe(whole);   // 조각을 이으면 원래 사진
  expect(pw[3].update.fields.parts).toEqual({ integerValue: '2' });
  expect([pw[4].update.fields.data.stringValue, pw[4].update.fields.url.stringValue, pw[4].update.fields.big.booleanValue]).toEqual(['', 'https://docs.google.com/sheets-images/giant-6', true]);
  expect(c.imageFetches.every(u => !/=s\d+$/.test(u))).toBe(true);                       // 크기 줄이기 주소는 안 써요(막혀 있어요)
  // 메뉴 '메인 사진 다시 불러오기': 메인에서 받은 사진은 다시 받고, 앱에서 올린 사진은 그대로
  const c2 = makeAppsScriptGlobals({ ss, groups: [], collections: { members: ms, contacts: cs, welcome: [], photos }, props: c.props });
  vm.createContext(c2); vm.runInContext(code, c2);
  c2.refreshMainPhotos();
  expect(allWrites(c2).filter(x => x.update && x.update.name.includes('/photos/')).map(x => x.update.name.split('/photos/')[1]).sort()).toEqual([b, d, e, e + '__p1', e + '__p2', g].sort());
  expect(c2.props.PHOTO_REFRESH).toBeUndefined();
});

test('읽기 한도 아끼기(보안): 사진 목록은 하루 한 번만 읽고, 연락처는 한 번 업데이트에 한 번만 읽어요. 다 못 받았거나 "다시 불러오기"면 바로', () => {
  const a = 'm_20010101_나사진';
  const ss = makeSpreadsheet(['메인'], { '메인': [MAIN_HEAD, mainRow('나사진', '2001-01-01', '', '')] });
  ss.getSheetByName('메인').getRange(2, 11).setValue({ getContentUrl: () => 'https://docs.google.com/sheets-images/fake-photo-2' });
  const coll = { members: [{ id: a, name: '나사진' }], contacts: [{ id: a, birth: '2001-01-01' }], welcome: [], photos: [] };
  const run = (props) => { const c = makeAppsScriptGlobals({ ss, groups: [], collections: coll, props }); vm.createContext(c); vm.runInContext(code, c); c.updateAttendanceSheet(); return c; };
  const reads = (c, col) => c.calls.filter(x => x.url.includes('/documents/' + col + '?')).length;
  const c1 = run({});
  expect(reads(c1, 'photos')).toBe(1);
  expect(reads(c1, 'contacts')).toBe(1);                         // 예전엔 메인 동기화·교적부에서 두 번 읽었어요
  expect(c1.props.PHOTO_SYNC_AT).toBeTruthy();
  const c2 = run(c1.props);                                      // 바로 다음 업데이트
  expect(reads(c2, 'photos')).toBe(0);
  c2.props.PHOTO_SYNC_AT = String(Number(c2.props.PHOTO_SYNC_AT) - 21 * 3600000);   // 21시간 지남
  expect(reads(run(c2.props), 'photos')).toBe(1);
  const p4 = { ...c2.props, PHOTO_SYNC_AT: String(Date.now()), PHOTO_PENDING: '1' };   // 지난번에 다 못 받음
  expect(reads(run(p4), 'photos')).toBe(1);
});

test('메인 동기화: 메인 이름이 "나동명01"처럼 생년 두 자리가 붙어 있어도 앱의 "나동명"(같은 생년월일)과 같은 사람', () => {
  const id = 'm_20010202_나동명';
  const { c } = mainCtx([mainRow('나동명01', '2001-02-02', '01011112222', '가짜시 1'), mainRow('나동명05', '2005-05-05', '01022223333', '가짜시 2')],
    [{ id, name: '나동명', birthYear: 2001 }], [{ id, phone: '010-1111-2222', address: '가짜시 1', birth: '2001-02-02' }]);
  c.updateAttendanceSheet();
  const made = writesOf(c).filter(([p]) => p.startsWith('members/')).map(([p, f]) => [p, f.name.stringValue]);
  expect(made).toEqual([['members/m_20050505_나동명', '나동명']]);              // 01은 이미 있는 사람, 05는 새로(이름은 '나동명')
});

test('중복 정리: 이름 뒤에 생년 두 자리가 붙은 교인은 원래 이름으로 합쳐요 (있으면 지우고, 없으면 원래 이름으로 만들고 지워요)', () => {
  const members = [{ id: 'm_20010202_나동명', name: '나동명', birthYear: 2001 }, { id: 'm_20010202_나동명01', name: '나동명01', birthYear: 2001, status: 'active' },
    { id: 'm_19920303_라새명92', name: '라새명92', birthYear: 1992, status: 'active' }, { id: 'm_20000101_정상', name: '정상', birthYear: 2000 }];
  const contacts = [{ id: 'm_20010202_나동명', phone: '', address: '', birth: '2001-02-02' }, { id: 'm_20010202_나동명01', phone: '010-1111-2222', address: '가짜시 1', birth: '2001-02-02' },
    { id: 'm_19920303_라새명92', phone: '010-3333-4444', address: '', birth: '1992-03-03' }];
  const c = ctxFor({ props: {}, collections: { members, contacts } });
  expect(c.mergeSuffixDuplicates()).toBe('합친 사람 2명 (새 이름으로 만든 사람 1명)');
  const w = c.commits.flatMap(x => x.writes);
  expect(w.filter(x => x.delete).map(x => x.delete.split('/documents/')[1])).toEqual(['members/m_20010202_나동명01', 'contacts/m_20010202_나동명01', 'members/m_19920303_라새명92', 'contacts/m_19920303_라새명92']);
  const up = w.filter(x => x.update).map(x => [x.update.name.split('/documents/')[1], x.update.fields]);
  expect(up.find(([p]) => p === 'members/m_19920303_라새명')[1].name).toEqual({ stringValue: '라새명' });
  expect(up.find(([p]) => p === 'contacts/m_20010202_나동명')[1].phone).toEqual({ stringValue: '010-1111-2222' });   // 비어 있던 연락처만 채워요
  expect(w.some(x => x.delete && x.delete.includes('정상'))).toBe(false);
});

test('중복 정리: 생년월일이 다르게 들어가 둘이 된 같은 사람(메인에는 한 명)은 목장에 연결된 쪽을 남기고 생년월일을 메인 값으로', () => {
  const members = [{ id: 'm_20070404_마생일', name: '마생일', birthYear: 2007 }, { id: 'm_20070414_마생일', name: '마생일', birthYear: 2007 }];
  const contacts = [{ id: 'm_20070404_마생일', phone: '010-1111-2222', address: '', birth: '2007-04-04' }, { id: 'm_20070414_마생일', phone: '010-1111-2222', address: '가짜시 1', birth: '2007-04-14' }];
  const ss = makeSpreadsheet(['메인'], { '메인': [MAIN_HEAD, mainRow('마생일', '2007-04-14', '01011112222', '가짜시 1')] });
  const c = makeAppsScriptGlobals({ ss, props: {}, groups: [{ id: 'g02', name: '은혜길', members: [{ name: '마생일', mid: 'm_20070404_마생일' }] }], collections: { members, contacts } });
  vm.createContext(c); vm.runInContext(code, c);
  c.mergeSuffixDuplicates();
  const w = c.commits.flatMap(x => x.writes);
  expect(w.filter(x => x.delete).map(x => x.delete.split('/documents/')[1])).toEqual(['members/m_20070414_마생일', 'contacts/m_20070414_마생일']);
  const fix = w.find(x => x.update && x.update.name.endsWith('contacts/m_20070404_마생일')).update.fields;
  expect([fix.birth, fix.address]).toEqual([{ stringValue: '2007-04-14' }, { stringValue: '가짜시 1' }]);
  // 다음 동기화부터는 메인의 마생일(2007-04-14)이 이 사람과 같은 사람으로 맞춰져요 (새로 안 만들어요)
  const r = mainCtx([mainRow('마생일', '2007-04-14', '01011112222', '가짜시 1')], [members[0]], [{ ...contacts[0], birth: '2007-04-14', address: '가짜시 1' }]);
  r.c.updateAttendanceSheet();
  expect(writesOf(r.c).filter(([p]) => p.startsWith('members/'))).toEqual([]);
});

/* ---------- '출결버스 기록' 탭 (앱 전에 쓰던 출결버스의 예전 출석) ---------- */
const HIST_HEAD = ['이름', '첫 출석', '마지막 출석', '출석 횟수', '출석한 날짜'];
test('출결버스 기록: 예전 연도 표가 새로 생기고(목장 칸 "출결버스"), 주일마다 "출", 분기 결산도 사람마다', () => {
  const cb = [HIST_HEAD, ['가하늘', '', '', 3, '2024-01-07, 2024-01-14, 2024-04-07'], ['나동명05', '', '', 1, '2024-01-14']];
  const ss = makeSpreadsheet(['출결버스 기록'], { '출결버스 기록': cb });
  const ms = [{ id: 'a', name: '가하늘' }, { id: 'n1', name: '나동명', birthYear: 2001 }, { id: 'n5', name: '나동명', birthYear: 2005 }];
  run(ss, [], { groups: [], collections: { members: ms, welcome: [], contacts: [] } });
  const sh = ss.getSheetByName('2024 출석현황');
  expect(sh).toBeTruthy();
  const width = 40, h1 = Array.from({ length: width }, (_, c) => sh.value(1, c + 1)), h2 = Array.from({ length: width }, (_, c) => sh.value(2, c + 1));
  const rowOf = (n) => { for (let r = 5; r < 20; r++) if (sh.value(r, 2) === n) return r; return -1; };
  expect(sh.value(rowOf('가하늘'), 1)).toBe('출결버스');
  expect(sh.value(rowOf('나동명05'), 1)).toBe('출결버스');
  const c7 = h2.indexOf('1/7') + 1, c14 = h2.indexOf('1/14') + 1;
  expect([sh.value(rowOf('가하늘'), c7), sh.value(rowOf('가하늘'), c14)]).toEqual(['출', '출']);
  expect([sh.value(rowOf('나동명05'), c7), sh.value(rowOf('나동명05'), c14)]).toEqual(['', '출']);
  expect([sh.value(3, c7), sh.value(3, c14)]).toEqual([1, 2]);                       // 총 참석
  const q1 = h1.indexOf('1분기 결산') + 1;
  expect([sh.value(rowOf('가하늘'), q1), sh.value(rowOf('가하늘'), q1 + 1)]).toEqual([2, '100%']);
  expect([sh.value(rowOf('나동명05'), q1), sh.value(rowOf('나동명05'), q1 + 1)]).toEqual([1, '50%']);
  expect(h1).toContain('2분기 결산');
});

test('출결버스 기록: 올해 표에서는 목장 명단의 그 사람 줄에 "출"이 더해지고(목자 O가 먼저), 앱 새가족 기록과 함께. 앱 명단에 없는 사람은 올해 표에 안 나와요', () => {
  const cb = [HIST_HEAD, ['가하늘', '', '', 2, '2026-10-04, 2026-11-22'], ['다예전', '', '', 1, '2026-10-04']];
  const ss = makeSpreadsheet(['출결버스 기록'], { '출결버스 기록': cb });
  const gs = [{ id: 'g01', name: '가목장', order: 1, members: [{ name: '가하늘', mid: 'a' }, { name: '나하늘', mid: 'b' }] }];
  const rs = [{ date: '2026-11-22', gid: 'g01', groupName: '가목장', present: ['나하늘'], worship: [], absent: ['가하늘'], guests: [] }];
  const wel = [{ id: '2026-11-22', date: '2026-11-22', checked: { b: { name: '나하늘' } } }];
  const ms = [{ id: 'a', name: '가하늘' }, { id: 'b', name: '나하늘' }];
  run(ss, rs, { groups: gs, collections: { members: ms, welcome: wel, contacts: [] } });
  const sh = ss.getSheetByName('2026 출석현황');
  const h2 = Array.from({ length: 30 }, (_, c) => sh.value(2, c + 1));
  const rowOf = (n) => { for (let r = 5; r < 20; r++) if (sh.value(r, 2) === n) return r; return -1; };
  const c104 = h2.indexOf('10/4') + 1, c1122 = h2.indexOf('11/22') + 1;
  expect(sh.value(rowOf('가하늘'), 1)).toBe('가목장');
  expect([sh.value(rowOf('가하늘'), c104), sh.value(rowOf('가하늘'), c1122)]).toEqual(['출', '출']);   // 목자 X여도 출결버스 출석이면 '출'
  expect(sh.value(rowOf('나하늘'), c1122)).toBe('O');
  expect(rowOf('다예전')).toBe(-1);                                                    // 올해 표에는 지금 교인만 (앱 명단에 없는 사람은 빼요)
});

test('출결버스 기록: 탭이 없으면 예전과 똑같고, 지난 연도 표는 내용이 그대로면 다시 그리지 않는다', () => {
  const cb = [HIST_HEAD, ['가하늘', '', '', 1, '2023-05-07']];
  const ss = makeSpreadsheet(['출결버스 기록'], { '출결버스 기록': cb });
  const opt = { groups: [], collections: { members: [{ id: 'a', name: '가하늘' }], welcome: [], contacts: [] } };
  const c1 = run(ss, [], opt);
  const old = ss.getSheetByName('2023 출석현황');
  old.cells['1,1'] = '표시';                     // 다시 그리면 지워지는 표시
  run(ss, [], { ...opt, props: c1.props });
  expect(ss.getSheetByName('2023 출석현황').cells['1,1']).toBe('표시');
  const plain = makeSpreadsheet();
  run(plain, records);
  expect(plain.getSheetByName('2023 출석현황')).toBeFalsy();
});

test('메뉴: 교인 명단의 기준은 "메인" 탭이라, 지운 탭을 쓰던 예전 가져오기 메뉴(전체인원·출결버스 가져오기)는 없다', () => {
  const ctx = makeAppsScriptGlobals({ ss: makeSpreadsheet() });
  const items = [];
  const menu = { addItem(label, fn) { items.push([label, fn]); return menu; }, addSeparator() { return menu; }, addToUi() { return menu; } };
  ctx.SpreadsheetApp.getUi = () => ({ createMenu: () => menu });
  vm.createContext(ctx); vm.runInContext(code, ctx);
  ctx.onOpen();
  const fns = items.map(i => i[1]);
  expect(fns).toContain('updateAttendanceSheet');
  expect(fns).toContain('mergeSuffixDuplicates');
  expect(fns).not.toContain('importRoster');
  expect(fns).not.toContain('importCheckbus');
  for (const f of fns) expect(typeof ctx[f]).toBe('function');                  // 메뉴에 있는 기능은 모두 실제로 있어요
});

/* ---------- '메인' 성별·상태, 졸업생 탭, 메인에서 지운 교인 정리 ---------- */
const MAIN_HEAD2 = ['', '생년월일', '성별', '연락처', '주소', '직업', '세례 유무', '세례일자', '교회명/집례목사', '등록일', '사진', '가족관계', '비고', '상태'];
const mrow2 = (name, birth, gender, status = '') => [name, birth, gender, '', '', '', '', '', '', '', '', '', '', status];
const allWrites = (c) => c.commits.flatMap(x => x.writes);
function mainCtx2(rows, members, contacts, props = {}) {
  const ss = makeSpreadsheet(['메인'], { '메인': [MAIN_HEAD2, ...rows] });
  const c = makeAppsScriptGlobals({ ss, groups: [], collections: { members, contacts, welcome: [], photos: [] }, props });
  vm.createContext(c); vm.runInContext(code, c);
  return { c, ss };
}
test('메인 동기화: 성별은 메인 → 앱(보이지 않는 글자는 무시), 상태 칸은 처음엔 메인 값, 빈칸은 앱 상태를 적어요', () => {
  const ms = [{ id: 'm_19960101_가하늘', name: '가하늘', birthYear: 1996 }, { id: 'm_20010101_나쉼표', name: '나쉼표', birthYear: 2001 }];
  const { c, ss } = mainCtx2([mrow2('가하늘', '1996-01-01', '\b남'), mrow2('나쉼표', '2001-01-01', '여', '장기결석자')], ms,
    [{ id: 'm_19960101_가하늘', birth: '1996-01-01' }, { id: 'm_20010101_나쉼표', birth: '2001-01-01' }]);
  c.updateAttendanceSheet();
  const w = allWrites(c).filter(x => x.update && x.updateMask);
  const a = w.find(x => x.update.name.endsWith('members/m_19960101_가하늘'));
  expect(a.update.fields).toEqual({ gender: { stringValue: '남' } });
  expect(a.updateMask.fieldPaths).toEqual(['gender']);
  const b = w.find(x => x.update.name.endsWith('members/m_20010101_나쉼표'));
  expect(b.update.fields).toEqual({ gender: { stringValue: '여' }, status: { stringValue: 'break' } });
  const sh = ss.getSheetByName('메인');
  expect(sh.value(2, 14)).toBe('재적');            // 빈칸 → 앱 상태
  expect(sh.value(3, 14)).toBe('장기결석자');
});

test('메인 동기화: 앱에서 상태를 바꾸면 메인 상태 칸도 바뀌고, 졸업이면 그 줄을 "졸업생" 탭으로 옮기고 메인에서 지워요', () => {
  const id1 = 'm_19960101_가하늘', id2 = 'm_20010101_나떠남', id3 = 'm_20020101_다그대로';
  const rows = [mrow2('가하늘', '1996-01-01', '남', '재적'), mrow2('나떠남', '2001-01-01', '여', '재적'), mrow2('다그대로', '2002-01-01', '여', '재적')];
  const cs = [{ id: id1, birth: '1996-01-01' }, { id: id2, birth: '2001-01-01' }, { id: id3, birth: '2002-01-01' }];
  let r = mainCtx2(rows, [{ id: id1, name: '가하늘', gender: '남' }, { id: id2, name: '나떠남', gender: '여' }, { id: id3, name: '다그대로', gender: '여' }], cs);
  r.c.updateAttendanceSheet();
  const props = r.c.props;
  // 앱에서 가하늘 → 장기결석자, 나떠남 → 졸업
  r = mainCtx2(rows, [{ id: id1, name: '가하늘', gender: '남', status: 'break' }, { id: id2, name: '나떠남', gender: '여', status: 'left' }, { id: id3, name: '다그대로', gender: '여' }], cs, props);
  r.c.updateAttendanceSheet();
  const sh = r.ss.getSheetByName('메인');
  expect([sh.value(2, 1), sh.value(2, 14)]).toEqual(['가하늘', '장기결석자']);
  expect([sh.value(3, 1), sh.value(3, 14)]).toEqual(['다그대로', '재적']);   // 나떠남 줄은 지워지고 한 칸씩 올라와요
  const arc = r.ss.getSheetByName('졸업생');
  expect(arc.value(1, 1)).toBe('졸업 처리일');
  expect(arc.value(1, 3)).toBe('생년월일');
  expect([arc.value(2, 2), arc.value(2, 3), arc.value(2, 15)]).toEqual(['나떠남', '2001-01-01', '졸업']);
  expect(arc.value(2, 1)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  // 메인에서 '졸업'이라고 적어도 같아요 (시트에서 바뀌면 시트가 이겨요)
  const props2 = r.c.props;
  r = mainCtx2([mrow2('가하늘', '1996-01-01', '남', '졸업')], [{ id: id1, name: '가하늘', gender: '남', status: 'break' }], cs, props2);
  r.c.updateAttendanceSheet();
  expect(allWrites(r.c).find(x => x.update && x.update.name.endsWith('members/' + id1)).update.fields.status).toEqual({ stringValue: 'left' });
  expect(r.ss.getSheetByName('메인').value(2, 1)).toBeFalsy();
  expect(r.ss.getSheetByName('졸업생').value(2, 2)).toBe('가하늘');
});

test('교인 정리: 메인에서 지운 사람(앱 새가족 등록·졸업생은 빼고)을 확인 후 앱에서 지우고, 올해 목장 명단에서도 빼요. "아니요"면 그대로', () => {
  const ms = [{ id: 'm_19960101_가하늘', name: '가하늘' }, { id: 'x1', name: '나지움' }, { id: 'x2', name: '다새로', isNew: true }, { id: 'x3', name: '라졸업', status: 'left' }];
  const gs = [{ id: '2026_g01', year: 2026, name: '가목장', order: 1, members: [{ name: '가하늘', mid: 'm_19960101_가하늘' }, { name: '나지움', mid: 'x1' }] },
    { id: '2025_g01', year: 2025, name: '옛목장', order: 1, members: [{ name: '나지움', mid: 'x1' }] }];
  const mk = (answer) => {
    const ss = makeSpreadsheet(['메인'], { '메인': [MAIN_HEAD2, mrow2('가하늘', '1996-01-01', '남', '재적')] });
    const c = makeAppsScriptGlobals({ ss, groups: gs, collections: { members: ms, contacts: [{ id: 'm_19960101_가하늘', birth: '1996-01-01' }], welcome: [], photos: [], notes: [] } });
    const asked = [];
    c.SpreadsheetApp.getUi = () => ({ alert: (t, body) => { asked.push([t, body]); return answer; }, ButtonSet: { YES_NO: 'YN' }, Button: { YES: 'yes', NO: 'no' } });
    vm.createContext(c); vm.runInContext(code, c);
    return { c, asked };
  };
  let { c, asked } = mk('no');
  expect(c.cleanupNotInMain()).toBe('취소');
  expect(asked[0][0]).toBe('메인에 없는 교인 1명을 앱에서 지울까요?');
  expect(asked[0][1]).toContain('나지움');
  expect(c.commits.length).toBe(0);
  ({ c } = mk('yes'));
  c.cleanupNotInMain();
  const w = allWrites(c);
  expect(w.filter(x => x.delete).map(x => x.delete.split('/documents/')[1]).filter(p => !p.includes('__p')).sort()).toEqual(['contacts/x1', 'members/x1', 'notes/x1', 'photos/x1']);
  expect(w.filter(x => x.delete && x.delete.includes('photos/x1__p')).length).toBe(7);   // 큰 사진 조각도
  const g = w.find(x => x.update && x.update.name.endsWith('groups/2026_g01'));
  expect(g.update.fields.members.arrayValue.values.map(v => v.mapValue.fields.name.stringValue)).toEqual(['가하늘']);
  expect(w.some(x => x.update && x.update.name.endsWith('groups/2025_g01'))).toBe(false);   // 지난 연도 목장은 그대로
});

test('목장 명단 자동 연결: "나하늘(군)"처럼 괄호가 붙어도, 동명이인은 "YY년 목장배치" 탭의 "나동명05"로 찾아 연결해요', () => {
  const ms = [{ id: 'a', name: '나하늘' }, { id: 'n1', name: '나동명', birthYear: 2001 }, { id: 'n5', name: '나동명', birthYear: 2005 }, { id: 'z', name: '라연결' }];
  const gs = [{ id: '2026_g01', year: 2026, name: '가목장', leader: '가목자', order: 1, members: [{ name: '나하늘(군)' }, { name: '나동명' }, { name: '라연결', mid: 'z' }, { name: '마없음' }] }];
  const place = [['목장', 'NO.', '이름', '성별'], ['가목자\n[소그룹실1]', '1', '가목자', '남'], ['', '2', '나동명05', '여'], ['다른목자', '1', '나동명01', '남']];
  const ss = makeSpreadsheet(['26년 목장배치(사진포함)'], { '26년 목장배치(사진포함)': place });
  const c = makeAppsScriptGlobals({ ss, groups: gs, collections: { members: ms, contacts: [], welcome: [] } });
  vm.createContext(c); vm.runInContext(code, c);
  c.updateAttendanceSheet();
  const g = allWrites(c).find(x => x.update && x.update.name.endsWith('groups/2026_g01'));
  const got = g.update.fields.members.arrayValue.values.map(v => [v.mapValue.fields.name.stringValue, (v.mapValue.fields.mid || {}).stringValue]);
  expect(got).toEqual([['나하늘(군)', 'a'], ['나동명', 'n5'], ['라연결', 'z'], ['마없음', undefined]]);
  expect(g.updateMask.fieldPaths).toEqual(['members']);
});

test('"군청년&결혼" 탭: 직접 적은 A~F열은 그대로, H열부터 목원 정보의 군입대·제대·결혼 날짜를 월별로. 탭이 없으면 만들지 않아요', () => {
  const ms = [{ id: 'a', name: '가하늘', gender: '남' }, { id: 'b', name: '나결혼', gender: '여' }, { id: 'c', name: '다졸업', status: 'left' }];
  const gs = [{ id: '2026_g01', year: 2026, name: '가목장', order: 1, members: [{ name: '가하늘', mid: 'a' }] }];
  const notes = [{ id: 'a', enlist: '2026-03-02', discharge: '2027-09-01', married: '', memo: '' }, { id: 'b', enlist: '', discharge: '', married: '2026-03-21', memo: '' },
    { id: 'c', enlist: '2026-05-01' }];
  const ss = makeSpreadsheet(['군청년&결혼'], { '군청년&결혼': [['25년 군청년'], ['이름', '생일', '목장', '주소', '비고', '전역일정'], ['손으로적음', '', '가목장', '가짜주소', '', '']] });
  run(ss, [], { groups: gs, collections: { members: ms, contacts: [], welcome: [], notes } });
  const sh = ss.getSheetByName('군청년&결혼');
  expect([sh.value(3, 1), sh.value(3, 4)]).toEqual(['손으로적음', '가짜주소']);      // 직접 적은 칸은 그대로
  const col = (r) => [8, 9, 10, 11, 12].map(c => sh.value(r, c) || '');
  expect(col(2)).toEqual(['월', '날짜', '구분', '이름', '2026 목장']);
  expect(col(3)).toEqual(['2026년 3월', '', '', '', '']);
  expect(col(4)).toEqual(['', '2026-03-02', '군입대', '가하늘', '가목장']);
  expect(col(5)).toEqual(['', '2026-03-21', '결혼', '나결혼', '미배정']);
  expect(col(6)).toEqual(['2027년 9월', '', '', '', '']);
  expect(col(7)).toEqual(['', '2027-09-01', '제대', '가하늘', '가목장']);
  expect(col(8).join('')).toBe('');                                                   // 졸업한 사람은 빼요
  const plain = makeSpreadsheet();
  run(plain, [], { groups: gs, collections: { members: ms, contacts: [], welcome: [], notes } });
  expect(plain.getSheetByName('군청년&결혼')).toBeNull();
});

test('교인 정리: 앱에서 등록한 새가족도 메인에 한 번 들어갔다가 메인에서 지우면 다시 붙이지 않고, 정리 메뉴로 앱에서 지워요(아직 메인에 안 들어간 새가족은 그대로)', () => {
  const ms = [{ id: 'm_19960101_가하늘', name: '가하늘' }, { id: 'n1', name: '나시험', isNew: true, registeredAt: '2026-11-24' }, { id: 'n2', name: '다새로', isNew: true }];
  const cs = [{ id: 'm_19960101_가하늘', birth: '1996-01-01' }, { id: 'n1', birth: '2000-01-01' }, { id: 'n2', birth: '2001-01-01' }];
  // 1) 처음: 나시험·다새로가 메인 아래에 붙어요
  let r = mainCtx2([mrow2('가하늘', '1996-01-01', '남', '재적')], ms.slice(0, 2), cs);
  r.c.updateAttendanceSheet();
  expect(r.ss.getSheetByName('메인').value(3, 1)).toBe('나시험');
  const props = r.c.props;
  // 2) 메인에서 나시험 줄을 지우고 업데이트 → 다시 붙지 않아요. 그사이 새로 등록한 다새로는 붙어요
  r = mainCtx2([mrow2('가하늘', '1996-01-01', '남', '재적')], ms, cs, props);
  r.c.updateAttendanceSheet();
  const sh = r.ss.getSheetByName('메인');
  expect([sh.value(3, 1), sh.value(4, 1)]).toEqual(['다새로', undefined]);
  // 3) 정리 메뉴: 나시험만 지워요
  const props2 = r.c.props;
  const ss = makeSpreadsheet(['메인'], { '메인': [MAIN_HEAD2, mrow2('가하늘', '1996-01-01', '남', '재적'), mrow2('다새로', '2001-01-01', '', '재적')] });
  const c = makeAppsScriptGlobals({ ss, groups: [], collections: { members: ms, contacts: cs, welcome: [], photos: [], notes: [] }, props: props2 });
  const asked = [];
  c.SpreadsheetApp.getUi = () => ({ alert: (t, b) => { asked.push(t + b); return 'yes'; }, ButtonSet: { YES_NO: 'YN' }, Button: { YES: 'yes' } });
  vm.createContext(c); vm.runInContext(code, c);
  c.cleanupNotInMain();
  expect(asked[0]).toContain('1명');
  expect(allWrites(c).filter(x => x.delete).map(x => x.delete.split('/documents/')[1]).filter(p => !p.includes('__p')).sort()).toEqual(['contacts/n1', 'members/n1', 'notes/n1', 'photos/n1']);
});

test('목자 칸이 비어 있어도 목장 이름이 교인 이름이면 그 사람이 목자: "기타" 줄에 안 나오고, 교적부에 "(목자)"', () => {
  const ss = makeSpreadsheet();
  const gs = [{ id: '2026_g01', year: 2026, name: '소망길', leader: '', order: 1, members: [{ name: '가하늘', mid: 'a' }] }];
  const ms = [{ id: 'l', name: '소망길' }, { id: 'a', name: '가하늘' }, { id: 'x', name: '나미배정' }];
  run(ss, [], { groups: gs, collections: { members: ms, welcome: [{ id: '2026-11-22', date: '2026-11-22', checked: { l: { name: '소망길' } } }], contacts: [] } });
  const sh = ss.getSheetByName('2026 출석현황');
  const etc = []; for (let r = 5; r < 20; r++) if (sh.value(r, 1) === '기타') etc.push(sh.value(r, 2));
  expect(etc).toEqual(['나미배정']);
  const book = ss.getSheetByName('교적부');
  const row = (n) => { for (let r = 3; r < 10; r++) if (book.value(r, 1) === n) return book.value(r, 4); };
  expect(row('소망길')).toBe('소망길(목자)');
});

test('올해 표: 지운 교인·졸업생의 예전 현장 출석은 "기타" 줄에 안 나오고, "나하늘(군)"과 기록 속 "나하늘"은 한 줄로 합쳐요', () => {
  const ss = makeSpreadsheet();
  const gs = [{ id: '2026_g01', year: 2026, name: '가목장', leader: '가목자', order: 1, members: [{ name: '나하늘(군)', mid: 'a' }] }];
  const rs = [{ date: '2026-11-15', gid: '2026_g01', groupName: '가목장', present: ['나하늘'], worship: [], absent: [], guests: [] },
    { date: '2026-11-22', gid: '2026_g01', groupName: '가목장', present: [], worship: [], absent: ['나하늘(군)'], guests: [] }];
  const ms = [{ id: 'a', name: '나하늘' }, { id: 'p', name: '다졸업', status: 'left' }];
  const wel = [{ id: '2026-11-22', date: '2026-11-22', checked: { gone: { name: '라지움' }, p: { name: '다졸업' } } }];
  run(ss, rs, { groups: gs, collections: { members: ms, welcome: wel, contacts: [] } });
  const sh = ss.getSheetByName('2026 출석현황');
  const names = []; for (let r = 5; r < 20; r++) if (sh.value(r, 2)) names.push([sh.value(r, 1), sh.value(r, 2)]);
  expect(names.map(x => x[1])).toEqual(['나하늘(군)']);                               // 한 줄, 지운 사람·졸업생은 없어요
  const head = Array.from({ length: 10 }, (_, c) => sh.value(2, c + 1));
  expect([sh.value(5, head.indexOf('11/15') + 1), sh.value(5, head.indexOf('11/22') + 1)]).toEqual(['O', 'X']);
});

test('"YYYY 목장 편성" 탭: 앱에서 짠 올해·다음 해 목장이 바로 시트에(목자 줄 먼저), 지난 연도는 안 만들어요. 새해가 되면 "2027 출석현황"은 2027 목장 기준', () => {
  const gs = [{ id: '2025_g01', year: 2025, name: '옛목장', order: 1, members: [{ name: '가하늘', mid: 'a' }] },
    { id: '2026_g01', year: 2026, name: '소망길', leader: '', order: 1, members: [{ name: '가하늘', mid: 'a' }] },
    { id: '2027_g01', year: 2027, name: '기쁨길', leader: '소망길', order: 1, members: [{ name: '가하늘', mid: 'a' }, { name: '나없음' }] },
    { id: '2027_g02', year: 2027, name: '은혜길', leader: '', order: 2, members: [{ name: '다쉼표' }] }];
  const ms = [{ id: 'a', name: '가하늘' }, { id: 's', name: '소망길' }, { id: 'c', name: '다쉼표', status: 'break' }];
  const ss = makeSpreadsheet();
  run(ss, [], { groups: gs, collections: { members: ms, contacts: [], welcome: [] } });
  expect(ss.getSheetByName('2025 목장 편성')).toBeNull();
  const t26 = ss.getSheetByName('2026 목장 편성'), t27 = ss.getSheetByName('2027 목장 편성');
  const rows = (sh) => { const out = []; for (let r = 3; r < 12; r++) if (sh.value(r, 1)) out.push([1, 2, 3, 4].map(c => sh.value(r, c))); return out; };
  expect(rows(t26)).toEqual([['소망길', '소망길', '소망길 (목자)', '재적'], ['소망길', '소망길', '가하늘', '재적']]);
  expect(rows(t27)).toEqual([['기쁨길', '소망길', '소망길 (목자)', '재적'], ['기쁨길', '소망길', '가하늘', '재적'], ['기쁨길', '소망길', '나없음', '교인 명단에 없음'], ['은혜길', '', '다쉼표', '장기결석자']]);
  // 2027년 1월: 출석현황은 2027 목장으로
  const ss2 = makeSpreadsheet();
  const rs = [{ date: '2027-01-03', gid: '2027_g01', groupName: '기쁨길', present: ['가하늘'], worship: [], absent: [], guests: [] }];
  run(ss2, rs, { groups: gs, now: '2027-01-04', collections: { members: ms, contacts: [], welcome: [] } });
  const y27 = ss2.getSheetByName('2027 출석현황');
  const names = []; for (let r = 5; r < 15; r++) if (y27.value(r, 1) && y27.value(r, 1) !== '기타') names.push([y27.value(r, 1), y27.value(r, 2)]);
  expect(names.slice(0, 1)).toEqual([['기쁨길', '가하늘']]);
  expect(names.map(x => x[0])).not.toContain('소망길');                                   // 2026 목장은 안 나와요
});
