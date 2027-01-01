// 구글 시트용 표 계산(buildGrid) 테스트 — 시트·Firebase 없이 계산 결과만 확인해요. 이름은 가짜예요.
import { test, expect } from '@playwright/test';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const ctx = {};
vm.createContext(ctx);
// Apps Script 프로젝트처럼 report(앱의 report.js와 같은 내용)와 시트 스크립트를 함께 읽어요
vm.runInContext(fs.readFileSync(path.join(here, '..', 'report.js'), 'utf8') + '\n' + fs.readFileSync(path.join(here, '..', 'sheets', 'attendance-sheet.gs'), 'utf8'), ctx);
const buildGrid = (g, r) => JSON.parse(JSON.stringify(ctx.buildGrid(g, r)));

const groups = [
  { id: 'g02', name: '2목장', order: 2, members: [{ name: '라은혜' }] },
  { id: 'g01', name: '1목장', order: 1, members: [{ name: '가목자' }, { name: '나하늘' }, { name: '다소망' }] },
];
const records = [
  { date: '2026-11-15', gid: 'g01', present: ['가목자'], worship: ['나하늘'], absent: ['다소망'] },
  { date: '2026-11-22', gid: 'g01', present: ['가목자', '나하늘'], worship: [], absent: ['다소망'] },
  { date: '2026-12-06', gid: 'g02', present: [], worship: ['라은혜'], absent: [] },
];

test('시트: 이름은 왼쪽(A 목장, B 이름), 목장 순서대로', () => {
  const { values } = buildGrid(groups, records);
  expect(values[1].slice(0, 2)).toEqual(['목장', '이름']);
  expect(values.slice(4).map(r => r[0] + '/' + r[1])).toEqual(['1목장/가목자', '1목장/나하늘', '1목장/다소망', '2목장/라은혜']);
});

test('시트: 월별 표 사이에 빈 열이 한 칸 있다', () => {
  const { values, months } = buildGrid(groups, records);
  expect(months.map(m => m.title)).toEqual(['2026년 11월', '2026년 12월']);
  // 11월 주일 1,8,15,22,29 중 마지막 기록(12/6)까지 → 5개, 12월은 12/6까지 → 1개
  expect(months[0]).toMatchObject({ col: 2, span: 5 });
  expect(months[1]).toMatchObject({ col: 8, span: 1 });   // 2+5 = 7번 열이 빈 열
  expect(values[1][7]).toBe('');
  expect(values[1].slice(2, 7)).toEqual(['11/1', '11/8', '11/15', '11/22', '11/29']);
  expect(values[1][8]).toBe('12/6');
});

test('시트: O / △ / X / 빈칸이 맞게 들어간다', () => {
  const { values } = buildGrid(groups, records);
  const row = n => values.find(r => r[1] === n);
  expect(row('가목자').slice(2, 7)).toEqual(['', '', 'O', 'O', '']);
  expect(row('나하늘').slice(2, 7)).toEqual(['', '', '△', 'O', '']);
  expect(row('다소망').slice(2, 7)).toEqual(['', '', 'X', 'X', '']);
  expect(row('라은혜')[8]).toBe('△');
  expect(row('라은혜')[4]).toBe('');   // 그 주 2목장 제출 없음 → 빈칸
});

test('시트: 명단에서 빠진 사람, 삭제된 목장도 과거 기록은 남는다', () => {
  const gs = [{ id: 'g01', name: '1목장', order: 1, members: [{ name: '가목자' }] }];
  const rs = [
    { date: '2026-11-22', gid: 'g01', present: ['가목자'], absent: ['옛목원'] },
    { date: '2026-11-22', gid: 'gX', groupName: '없어진목장', present: ['바다온'] },
  ];
  const { values } = buildGrid(gs, rs);
  const names = values.slice(4).map(r => r[1]);
  expect(names).toEqual(['가목자', '옛목원', '바다온']);
  expect(values.find(r => r[1] === '옛목원')[values[1].indexOf('11/22')]).toBe('X');
  expect(values.find(r => r[1] === '바다온')[0]).toBe('없어진목장');   // 기록에 남은 목장 이름 그대로
});

test('시트: 기록이 하나도 없으면 머리글만 있다', () => {
  const { values, months } = buildGrid(groups, []);
  expect(months).toEqual([]);
  expect(values[1]).toEqual(['목장', '이름']);
  expect(values.length).toBe(4 + 4);   // 머리글 4줄 + 4명
});

// 웹 앱 신호(doPost): 잠금으로 한 번에 하나씩, 실패해도 잠금은 풀린다
function webAppCtx(lockOk, updateThrows) {
  const c = { released: 0, runs: 0, props: {}, triggers: [], now: Date.parse('2027-01-03T02:00:00Z') };
  c.LockService = { getScriptLock: () => ({ tryLock: () => lockOk, releaseLock: () => { c.released++; } }) };
  c.ContentService = { createTextOutput: t => t };
  c.PropertiesService = { getScriptProperties: () => ({
    getProperty: (k) => (k in c.props ? c.props[k] : null),
    setProperty: (k, v) => { c.props[k] = String(v); },
    deleteProperty: (k) => { delete c.props[k]; } }) };
  c.ScriptApp = {
    newTrigger: (fn) => ({ timeBased: () => ({ after: (ms) => ({ create: () => { c.triggers.push({ fn, ms }); } }) }) }),
    getProjectTriggers: () => c.triggers.map((t) => ({ getHandlerFunction: () => t.fn, _t: t })),
    deleteTrigger: (x) => { c.triggers = c.triggers.filter((t) => t !== x._t); } };
  c.console = { error() {} };
  vm.createContext(c);
  vm.runInContext(fs.readFileSync(path.join(here, '..', 'sheets', 'attendance-sheet.gs'), 'utf8'), c);
  vm.runInContext('Date.now = function () { return __now(); };', Object.assign(c, { __now: () => c.now }));
  c.updateAttendanceSheet = () => { c.runs++; if (updateThrows) throw new Error('x'); };
  return c;
}
test('시트 신호: 정상이면 업데이트하고 ok', () => {
  const c = webAppCtx(true, false);
  expect(c.doPost({})).toBe('ok'); expect(c.runs).toBe(1); expect(c.released).toBe(1);
});
test('시트 신호: 다른 업데이트가 진행 중이면 기다리다 busy', () => {
  const c = webAppCtx(false, false);
  expect(c.doPost({})).toBe('busy'); expect(c.runs).toBe(0);
});
test('시트 신호: 오류가 나면 숨기지 않고 실패로 알리고, 잠금은 푼다', () => {
  const c = webAppCtx(true, true);
  expect(() => c.doPost({})).toThrow();
  expect(c.released).toBe(1);
});

test('시트: 같은 목장이 이어지는 행은 병합 범위로 묶인다', () => {
  const { groupRuns, values } = buildGrid(groups, records);
  // 머리글 4줄 다음부터: 1목장 3명(0부터 4~6), 2목장 1명(7)
  expect(groupRuns).toEqual([{ start: 4, span: 3 }, { start: 7, span: 1 }]);
  groupRuns.forEach(g => { for (let i = 0; i < g.span; i++) expect(values[g.start + i][0]).toBe(values[g.start][0]); });
});

test('시트: 맨 위 3번째 줄에 날짜별 총 참석(O+△)이 나온다', () => {
  const { values } = buildGrid(groups, records);
  expect(values[2].slice(0, 2)).toEqual(['전체', '총 참석']);
  const col = d => values[1].indexOf(d);
  expect(values[2][col('11/15')]).toBe(2);   // 가목자 O + 나하늘 △
  expect(values[2][col('11/22')]).toBe(2);   // 가목자 O + 나하늘 O
  expect(values[2][col('12/6')]).toBe(1);    // 라은혜 △
  expect(values[2][col('11/8')]).toBe('');   // 그날 제출 없음
});

test('연도별 시트: 기록이 있는 연도 + 올해, 최신 연도부터', () => {
  const rs = [{ date: '2025-12-28' }, { date: '2026-01-04' }, { date: '2026-11-22' }];
  expect(JSON.parse(JSON.stringify(ctx.yearsToWrite(rs, 2026)))).toEqual([2026, 2025]);
  expect(JSON.parse(JSON.stringify(ctx.yearsToWrite([], 2027)))).toEqual([2027]);          // 기록 없어도 올해 시트
  expect(JSON.parse(JSON.stringify(ctx.yearsToWrite(rs, 2027)))).toEqual([2027, 2026, 2025]);
  expect(ctx.sheetNameForYear(2026)).toBe('2026 출석현황');
});

test('연도별 시트: 그 해 기록만 표에 들어가고 제목에 연도가 붙는다', () => {
  const rs = [
    { date: '2025-12-28', gid: 'g01', present: ['가목자'], absent: [] },
    { date: '2026-01-04', gid: 'g01', present: [], absent: ['가목자'] },
  ];
  const y26 = rs.filter(r => r.date.startsWith('2026'));
  const { values, months } = buildGrid(groups, y26.length ? y26 : [], );
  expect(months.map(m => m.title)).toEqual(['2026년 1월']);
  const titled = JSON.parse(JSON.stringify(ctx.buildGrid(groups, y26, '2026년 청년부 출석')));
  expect(titled.values[0][0]).toBe('2026년 청년부 출석');
  expect(values[1]).not.toContain('12/28');
});

test('시트: 총 참석 아래 4번째 줄에 날짜별 방문자 수 합계가 나온다', () => {
  const gs = [{ id: 'g01', name: '1목장', order: 1, members: [{ name: '가목자' }] },
              { id: 'g02', name: '2목장', order: 2, members: [{ name: '나하늘' }] }];
  const rs = [
    { date: '2026-11-22', gid: 'g01', present: ['가목자'], absent: [], guests: ['가짜1', '가짜2'] },
    { date: '2026-11-22', gid: 'g02', present: ['나하늘'], absent: [], guests: ['가짜3', '가짜4', '가짜5'] },
    { date: '2026-11-15', gid: 'g01', present: [], absent: ['가목자'], guests: [] },
  ];
  const { values } = buildGrid(gs, rs);
  expect(values[3].slice(0, 2)).toEqual(['전체', '방문자 수']);
  const col = d => values[1].indexOf(d);
  expect(values[3][col('11/22')]).toBe(5);    // 1목장 2명 + 2목장 3명
  expect(values[3][col('11/15')]).toBe(0);    // 제출은 했지만 방문자 없음
  expect(values[3][col('11/8')]).toBe('');    // 제출 없음
  expect(values[2][col('11/22')]).toBe(2);    // 총 참석은 그대로 O+△
});

test('시트: 목장별 방문자 수 줄은 만들지 않는다', () => {
  const gs = [{ id: 'g01', name: '1목장', order: 1, members: [{ name: '가목자' }], countGuests: true }];
  const rs = [{ date: '2026-11-22', gid: 'g01', present: ['가목자'], absent: [], guests: ['가짜1'] }];
  const { values } = buildGrid(gs, rs);
  expect(values.slice(4).map(r => r[1])).toEqual(['가목자']);
});

test('분기 결산: 분기가 끝나는 달 뒤에 "N분기 결산" 두 칸(출석일수·출석률), 사람마다 O·△·출을 세요', () => {
  const groups = [{ id: 'g01', name: '가목장', order: 1, members: [{ name: '가하늘' }, { name: '나목원' }] }];
  const records = [
    { date: '2026-09-20', gid: 'g01', present: ['가하늘'], worship: [], absent: ['나목원'] },
    { date: '2026-09-27', gid: 'g01', present: [], worship: ['가하늘', '나목원'], absent: [] },
    { date: '2026-10-04', gid: 'g01', present: ['가하늘'], worship: [], absent: ['나목원'] },
  ];
  const { values } = buildGrid(groups, records);
  const h1 = values[0], h2 = values[1];
  const q3 = h1.indexOf('3분기 결산'), q4 = h1.indexOf('4분기 결산');
  expect(q3).toBeGreaterThan(h2.indexOf('9/27'));                       // 9월 뒤
  expect(q4).toBeGreaterThan(h2.indexOf('10/4'));                       // 10월 뒤(마지막)
  expect([h2[q3], h2[q3 + 1]]).toEqual(['출석일수', '출석률']);
  const row = (n) => values.find(r => r[1] === n);
  expect([row('가하늘')[q3], row('가하늘')[q3 + 1]]).toEqual([2, '100%']);
  expect([row('나목원')[q3], row('나목원')[q3 + 1]]).toEqual([1, '50%']);
  expect([row('나목원')[q4], row('나목원')[q4 + 1]]).toEqual([0, '0%']);
  expect(h1.filter(x => /분기 결산/.test(x))).toEqual(['3분기 결산', '4분기 결산']);
});

/* ---------- 보안: 공개된 시트 신호 주소를 마구 불러도 읽기 한도를 다 쓰지 않게 ---------- */
test('시트 신호(보안): 2분 안에 또 온 신호는 바로 업데이트하지 않고, 2분 뒤 한 번에 해요(예약은 하나만)', () => {
  const c = webAppCtx(true, false);
  expect(c.doPost({})).toBe('ok'); expect(c.runs).toBe(1);
  for (let i = 0; i < 50; i++) { c.now += 1000; expect(c.doPost({})).toBe('later'); }
  expect(c.runs).toBe(1);                                   // 50번 불러도 업데이트는 그대로 1번
  expect(c.triggers.length).toBe(1);                        // 밀린 업데이트 예약은 하나만
  expect(c.triggers[0].fn).toBe('signalCatchUp');
  c.now += 120000; c.signalCatchUp();
  expect(c.runs).toBe(2); expect(c.triggers.length).toBe(0); // 예약은 한 번 돌고 사라져요
  c.signalCatchUp(); expect(c.runs).toBe(2);                // 밀린 게 없으면 안 돌아요
});
test('시트 신호(보안): 신호로 하는 업데이트는 하루 12번까지, 다음 날(한국 시간)엔 다시 돼요', () => {
  const c = webAppCtx(true, false);
  for (let i = 0; i < 30; i++) { c.doPost({}); c.now += 121000; }
  expect(c.runs).toBe(12);
  expect(c.doPost({})).toBe('limit');
  c.props.SIGNAL_PENDING = '1'; c.signalCatchUp(); expect(c.runs).toBe(12);   // 예약도 한도를 지켜요
  c.now = Date.parse('2027-01-03T15:00:01Z');                // 한국 1월 4일 0시 지남
  expect(c.doPost({})).toBe('ok'); expect(c.runs).toBe(13);
});
test('시트 신호(보안): 주소를 그냥 열어 보는 것(GET)은 업데이트를 하지 않아요', () => {
  const c = webAppCtx(true, false);
  expect(c.doGet({})).toBe('ok'); expect(c.runs).toBe(0);
});
