// 청년부 출석 앱 핵심 기능 테스트
// - 모든 테스트는 '체험 모드'(브라우저 안에만 저장)로 돌고, 이름은 전부 가짜입니다.
// - 1234 / 0000은 체험 모드 전용 비밀번호이며 실제 서비스 비밀번호가 아닙니다.
import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';

const EDIT_PW = '1234';
const VIEW_PW = '0000';
const NF_PW = '5678';   // 체험 모드 전용 새가족팀 비밀번호

async function login(page, pw) {
  await page.fill('#pw', pw);
  await page.click('#pwGo');
}
async function setupGroups(page) {
  await page.goto('/');
  await login(page, EDIT_PW);
  await page.goto('/#check');
  await page.click('#make13');
  await page.click('#cfmY');                                                 // '정말 만들까요?' → 네
  await expect(page.locator('.gp')).toHaveCount(13);
}
async function fillRoster(page, names) {
  await page.click('#edit');
  await page.fill('#en', '테스트 목장');
  await page.fill('#el', '가목자');
  await page.fill('#em', names.join('\n'));
  await page.click('#eSave');
  await expect(page.locator('.m')).toHaveCount(names.length);
}

test('로그인 전에는 출석 정보가 보이지 않는다', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#pw')).toBeVisible();
  await expect(page.locator('#v-dashboard')).toBeHidden();
  await expect(page.locator('#v-check')).toBeHidden();
  await expect(page.locator('.tabs')).toBeHidden();
});

test('틀린 비밀번호는 거절된다', async ({ page }) => {
  await page.goto('/');
  await login(page, '9999');
  await expect(page.locator('#pwMsg')).toContainText('맞지 않아요');
  await expect(page.locator('#v-dashboard')).toBeHidden();
});

test('목장 13개를 한 번에 만든다', async ({ page }) => {
  await setupGroups(page);
  await expect(page.locator('.gp').first()).toContainText('1목장');
  await expect(page.locator('.gp').last()).toContainText('13목장');
});

test('명단 수정 후 출석을 제출하면 대시보드에 반영된다', async ({ page }) => {
  await setupGroups(page);
  await fillRoster(page, ['가목자', '나하늘', '다소망', '라은혜*', '마다온']);
  await expect(page.locator('.m em')).toHaveCount(1); // 새가족 표시 1명
  for (const n of ['가목자', '나하늘', '라은혜']) await page.click(`.m[data-n="${n}"]`);
  await page.fill('#guests', '가짜방문자');
  await page.click('#submit');
  await expect(page.locator('.gp[aria-pressed=true]')).toContainText('제출됨');

  await page.goto('/#dashboard');
  await expect(page.locator('#tTotal')).toContainText('3');
  await expect(page.locator('#tTotal')).toContainText('/ 5명');
  await expect(page.locator('#kSub')).toHaveText('1 / 13');
  await expect(page.locator('#kNew')).toHaveText('1명');
  await expect(page.locator('#kGuest')).toHaveText('1명');

  await page.click('[data-open]');
  const detail = page.locator('.detail').first();
  await expect(detail).toContainText('출석 3명');
  await expect(detail).toContainText('결석 2명');
  await expect(detail).toContainText('다소망');
  await expect(detail).toContainText('가짜방문자');
});

test('다시 제출하면 이전 기록을 덮어쓴다', async ({ page }) => {
  await setupGroups(page);
  await fillRoster(page, ['가목자', '나하늘', '다소망']);
  await page.click('#all');
  await page.click('#submit');
  await expect(page.locator('#submit')).toHaveText('다시 제출');
  await page.click('#none');
  await page.click('.m[data-n="가목자"]');
  await page.click('#submit');
  await page.goto('/#dashboard');
  await expect(page.locator('#tTotal')).toContainText('1');
  await expect(page.locator('#tTotal')).toContainText('/ 3명');
});

test('다른 주일로 넘기면 그 주 기록만 보인다', async ({ page }) => {
  await setupGroups(page);
  await fillRoster(page, ['가목자', '나하늘']);
  await page.click('#all');
  await page.click('#submit');
  await page.goto('/#dashboard');
  await expect(page.locator('#kSub')).toHaveText('1 / 13');
  await page.click('#prev');
  await expect(page.locator('#kSub')).toHaveText('0 / 13');
  await page.click('#next');
  await expect(page.locator('#kSub')).toHaveText('1 / 13');
});

test('보기 비밀번호로는 대시보드만 보고 편집은 못 한다', async ({ page }) => {
  await setupGroups(page);
  await page.click('#logout');
  await login(page, VIEW_PW);
  await page.goto('/#dashboard');
  await expect(page.locator('#kSub')).toHaveText('0 / 13');
  await page.goto('/#check');
  await expect(page.locator('#checkBody')).toContainText('보기 전용');
  await expect(page.locator('#submit')).toHaveCount(0);
  await expect(page.locator('#edit')).toHaveCount(0);
});

test('로그아웃하면 비밀번호 화면으로 돌아가고 다시 로그인할 수 있다', async ({ page }) => {
  await page.goto('/');
  await login(page, VIEW_PW);
  await expect(page.locator('#v-dashboard')).toBeVisible();
  await page.click('#logoutD');
  await expect(page.locator('#pw')).toBeVisible();
  await expect(page.locator('#v-dashboard')).toBeHidden();
  await login(page, VIEW_PW);
  await expect(page.locator('#v-dashboard')).toBeVisible();
});

test('이름에 코드를 넣어도 실행되지 않는다 (보안)', async ({ page }) => {
  await setupGroups(page);
  const evil = '<img src=x onerror="window.__hacked=1">';
  await fillRoster(page, [evil]);
  await page.goto('/#dashboard');
  await page.click('[data-open]');
  await expect(page.locator('.detail')).toContainText(evil);
  expect(await page.evaluate(() => window.__hacked)).toBeUndefined();
});

test('꾹 누르면 △(예배만), 다시 짧게 누르면 결석이 된다', async ({ page }) => {
  await setupGroups(page);
  await fillRoster(page, ['가목자', '나하늘', '다소망']);
  await page.click('.m[data-n="가목자"]');                 // 짧게 → O
  const target = page.locator('.m[data-n="나하늘"]');
  await target.hover();
  await page.mouse.down(); await page.waitForTimeout(700); await page.mouse.up();   // 꾹 → △
  await expect(target).toHaveAttribute('aria-pressed', 'mixed');
  await expect(target.locator('.dot')).toHaveText('△');
  await expect(page.locator('.m[data-n="가목자"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#cnt')).toContainText('2 / 3명 출석');
  await expect(page.locator('#cnt')).toContainText('O 1 · △ 1');

  await page.click('#submit');
  await page.goto('/#dashboard');
  await expect(page.locator('#tTotal')).toContainText('2');        // 예배 출석 = O + △
  await expect(page.locator('#kGroup')).toHaveText('1명');         // 목장모임 = O만
  await page.click('[data-open]');
  await expect(page.locator('.detail')).toContainText('예배만 △ 1명');
  await expect(page.locator('.detail')).toContainText('결석 1명');

  await page.goto('/#check');
  const again = page.locator('.m[data-n="나하늘"]');
  await expect(again).toHaveAttribute('aria-pressed', 'mixed');   // 저장된 △가 다시 보임
  await again.click();                                             // 짧게 → 결석
  await expect(again).toHaveAttribute('aria-pressed', 'false');
});

test('비밀번호 칸에 키보드로 직접 칠 수 있다 (실제 키 입력)', async ({ page }) => {
  await page.goto('/');
  await page.locator('#pw').pressSequentially('900000');          // 진짜 키보드처럼 한 글자씩
  expect(await page.locator('#pw').inputValue()).toBe('900000');
  await page.locator('#pw').press('Enter');                       // 엔터로 제출
  await expect(page.locator('#pwMsg')).toContainText('맞지 않아요');
  expect(await page.locator('#pw').inputValue()).toBe('');        // 틀리면 칸이 비워진다
  await page.locator('#pw').pressSequentially(EDIT_PW);
  await page.locator('#pw').press('Enter');
  await expect(page.locator('#v-dashboard')).toBeVisible();
});

test('저장하면 구글 시트에 업데이트 신호를 보내고, 연달아 저장하면 한 번으로 모은다', async ({ page, request }) => {
  await request.get('/__reset');
  await setupGroups(page);                                  // 목장 13개 저장 = 연달아 13번
  await page.waitForTimeout(3600);
  expect(await (await request.get('/__pings')).text()).toBe('1');
  await fillRoster(page, ['가목자', '나하늘']);
  await page.click('#all');
  await page.click('#submit');
  await page.waitForTimeout(3600);
  expect(Number(await (await request.get('/__pings')).text())).toBeGreaterThanOrEqual(2);
});

test('구글 시트 버튼은 새가족팀에게만 보이고 새 탭으로 열린다', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#sheetLink')).toBeHidden();           // 로그인 전
  await login(page, NF_PW);
  const link = page.locator('#sheetLink');
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute('href', /docs\.google\.com\/spreadsheets\/d\//);
  await expect(link).toHaveAttribute('target', '_blank');
  await expect(link).toContainText('구글 시트');
});

test('보기 권한에는 구글 시트 버튼도 링크 주소도 없다', async ({ page }) => {
  await page.goto('/');
  await login(page, VIEW_PW);
  await expect(page.locator('#v-dashboard')).toBeVisible();
  const link = page.locator('#sheetLink');
  await expect(link).toBeHidden();
  expect(await link.getAttribute('href')).toBeNull();
});

test('목자에게는 구글 시트 버튼이 보이지만 링크 주소가 없고, 누르면 접근권한이 없다고 뜬다', async ({ page, context }) => {
  await page.goto('/');
  await login(page, EDIT_PW);
  const link = page.locator('#sheetLink');
  await expect(link).toBeVisible();
  expect(await link.getAttribute('href')).toBeNull();
  const pages = context.pages().length;
  await link.click();
  await expect(page.locator('#toast')).toHaveText('접근권한이 없습니다.');
  await expect(page.locator('#toast')).toHaveClass(/on/);
  expect(context.pages().length).toBe(pages);                       // 새 탭이 열리지 않음
  expect(page.url()).not.toContain('docs.google.com');
});

test('새가족팀은 목장 출석 체크·명단 수정을 못 한다', async ({ page }) => {
  await page.goto('/');
  await login(page, NF_PW);
  await page.goto('/#check');
  await expect(page.locator('#checkBody')).toContainText('새가족팀으로 들어오셨어요');
  await expect(page.locator('#make13')).toHaveCount(0);
  await expect(page.locator('#edit')).toHaveCount(0);
});

test('연도가 바뀌면 목장을 새로 만들고, 지난 연도 목장·기록은 그대로 남는다', async ({ page }) => {
  // 2026년 목장·기록이 있는 상태에서, 시계를 2027년 1월로 돌려요
  await page.clock.install({ time: new Date('2027-01-05T03:00:00Z') });
  await page.goto('/');
  const g26 = { id: 'g01', name: '테스트 목장', order: 1, leader: '가목자', members: [{ name: '가목자', isNew: false }, { name: '나하늘', isNew: false }] };
  await page.evaluate((x) => localStorage.setItem('demo', JSON.stringify(x)), { groups: { g01: g26 },
    att: { '2026-11-22_g01': { date: '2026-11-22', gid: 'g01', groupName: '테스트 목장', present: ['나하늘'], worship: [], absent: ['가목자'], guests: [] } } });
  await page.reload();
  await login(page, EDIT_PW);
  await page.goto('/#check');
  await expect(page.locator('#date')).toHaveValue('2027-01-03');
  await expect(page.locator('#make13')).toBeVisible();                      // 2027년 목장은 아직 없음
  await page.click('#make13');
  await page.click('#cfmY');                                                 // '정말 만들까요?' → 네
  await expect(page.locator('.gp')).toHaveCount(13);
  await page.click('#edit');
  await page.fill('#en', '테스트 목장');                                     // 같은 이름으로 바꿔도
  await page.fill('#em', '새목원');
  await page.click('#eSave');
  // 2026년으로 돌아가면 예전 명단·기록이 그대로
  await page.fill('#date', '2026-11-22');
  await page.goto('/#dashboard');
  await expect(page.locator('#rows .row')).toHaveCount(1);
  await page.click('[data-open]');
  await expect(page.locator('.detail')).toContainText('나하늘');
  await expect(page.locator('.detail')).not.toContainText('새목원');
  const demo = await page.evaluate(() => JSON.parse(localStorage.getItem('demo')));
  expect(Object.keys(demo.groups).filter(i => i.startsWith('2027_')).length).toBe(13);
  expect(demo.groups.g01).toEqual(g26);                                     // 2026 목장은 그대로
  // 출석은 한 달(31일) 안의 날짜만 고칠 수 있어요: 1/5 기준 12/27은 되고 11/22는 안 돼요
  await page.goto('/#check');
  await expect(page.locator('.lockmsg')).toContainText('한 달이 지난');
  await expect(page.locator('#submit')).toHaveCount(0);
  await page.fill('#date', '2026-12-27');
  await expect(page.locator('#submit')).toBeVisible();
  // 2월이 되면 작년 목장은 아예 잠겨요
  await page.clock.setFixedTime(new Date('2027-02-01T03:00:00Z'));
  await page.reload();
  await login(page, EDIT_PW);
  await page.fill('#date', '2026-12-27');
  await page.goto('/#check');
  await expect(page.locator('#checkBody')).toContainText('지난 연도');
  await expect(page.locator('#submit')).toHaveCount(0);
});

test('출석은 한 달(31일) 전 기록까지만 고칠 수 있다: 그보다 옛날은 보기만 (목자·새가족팀 모두)', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-11-24T03:00:00Z') });
  await seed(page, { members: FAKE_MEMBERS, welcome: { '2026-10-18': { date: '2026-10-18', checked: { m_19960707_가하늘: { name: '가하늘', at: 'x' } } } },
    groups: { g01: { id: 'g01', name: '1목장', order: 1, members: [{ name: '가하늘', isNew: false }] } } });
  await login(page, EDIT_PW);
  await page.goto('/#check');
  await page.fill('#date', '2026-10-25');                                   // 30일 전 → 됨
  await expect(page.locator('#submit')).toBeVisible();
  await page.fill('#date', '2026-10-18');                                   // 37일 전 → 보기만
  await expect(page.locator('.lockmsg')).toContainText('2026.10.24 이후');
  await expect(page.locator('#submit')).toHaveCount(0);
  await expect(page.locator('.m').first()).toBeDisabled();
  await page.evaluate(() => window.__store.logout());
  await login(page, NF_PW);
  await page.fill('#date', '2026-10-18');
  await page.goto('/#welcome');
  await expect(page.locator('#welcomeBody .lockmsg')).toContainText('한 달이 지난');
  await expect(page.locator('#wChk [data-chk]')).toHaveCount(0);           // 체크된 사람은 보이지만 취소 못 함
  await expect(page.locator('#wChk')).toContainText('가하늘');
  await page.click('#wRegBtn');                                             // 새가족 등록은 되지만, 그날 출석 체크 칸은 없음
  await expect(page.locator('#rChk')).toHaveCount(0);
});

test('지난 연도는 출석·명단을 고칠 수 없다 (보기만)', async ({ page }) => {
  await page.goto('/');
  await login(page, EDIT_PW);
  await page.fill('#date', '2025-11-30');
  await page.goto('/#check');
  await expect(page.locator('#checkBody')).toContainText('지난 연도');
  await expect(page.locator('#make13')).toHaveCount(0);
  await expect(page.locator('#submit')).toHaveCount(0);
});

test('출석체크에 제출자 칸이 없다', async ({ page }) => {
  await setupGroups(page);
  await fillRoster(page, ['가목자']);
  await expect(page.locator('#by')).toHaveCount(0);
  await expect(page.locator('#checkBody')).not.toContainText('제출자');
});

test('메모는 대시보드 맨 아래에 목장별로 모여 보인다', async ({ page }) => {
  await setupGroups(page);
  await fillRoster(page, ['가목자', '나하늘']);                    // 1번째 목장 이름이 '테스트 목장'이 됨
  await page.click('#all');
  await page.fill('#memo', '가짜 기도제목: 시험 기간');
  await page.click('#submit');
  await page.click('.gp >> nth=1');                               // 2목장: 메모 없이 제출
  await page.click('#edit'); await page.fill('#em', '다소망'); await page.click('#eSave');
  await page.click('#all'); await page.click('#submit');

  await page.goto('/#dashboard');
  const memos = page.locator('#memos .memo');
  await expect(memos).toHaveCount(1);                             // 메모 남긴 목장만
  await expect(memos.first()).toContainText('테스트 목장');
  await expect(memos.first()).toContainText('가짜 기도제목: 시험 기간');
  // 메모 칸은 목장별 출석 목록보다 아래에 있다
  const rowsY = (await page.locator('#rows').boundingBox()).y;
  const memoY = (await page.locator('#memos').boundingBox()).y;
  expect(memoY).toBeGreaterThan(rowsY);
  // 목장 상세에는 메모가 중복으로 나오지 않는다
  await page.click('[data-open]');
  await expect(page.locator('.detail')).not.toContainText('가짜 기도제목');
});

test('메모가 하나도 없으면 안내 문구가 보인다', async ({ page }) => {
  await page.goto('/');
  await login(page, VIEW_PW);
  await expect(page.locator('#memos')).toContainText('메모가 없어요');
});

test('방문자 숫자 칸과 "방문자를 숫자로도 기록" 설정은 없다 (방문자는 이름으로만)', async ({ page }) => {
  await setupGroups(page);
  await fillRoster(page, ['가목자']);
  await expect(page.locator('#guestN')).toHaveCount(0);
  await page.click('#edit');
  await expect(page.locator('#ecg')).toHaveCount(0);
  await expect(page.locator('#checkBody')).not.toContainText('방문자를 숫자로도 기록');
});

test('화면 왼쪽 위 제목은 "강서성결교회 청년부 출석부"이고 Made by·연결 상태 글자는 없다', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('.top h1')).toHaveText('강서성결교회 청년부 출석부');
  await login(page, EDIT_PW);
  await expect(page.locator('.top h1')).toHaveText('강서성결교회 청년부 출석부');
  await expect(page.locator('body')).not.toContainText('Made by');
  await expect(page.locator('.top')).not.toContainText('연결됨');
});

/* ---------- 교인 명단 연결 ---------- */
// 체험 모드 저장소에 가짜 교인 명단을 미리 넣어요
async function seed(page, data) {
  await page.goto('/');
  await page.evaluate((d) => localStorage.setItem('demo', JSON.stringify(d)), data);
  await page.reload();
}
const FAKE_MEMBERS = {
  m_19960707_가하늘: { name: '가하늘', birthYear: 1996, hint: '가목장', status: 'active' },
  m_20010202_다은혜: { name: '다은혜', birthYear: 2001, hint: '새가족팀', status: 'active' },
  m_20050505_다은혜: { name: '다은혜', birthYear: 2005, hint: '라목장', status: 'active' },
};

test('명단 수정: 교인 명단과 연결되고, 동명이인은 목자가 골라서 저장·제출된다', async ({ page }) => {
  await seed(page, { members: FAKE_MEMBERS });
  await login(page, EDIT_PW);
  await page.goto('/#check');
  await page.click('#make13');
  await page.click('#cfmY');                                                 // '정말 만들까요?' → 네
  await page.click('#edit');
  await page.fill('#em', '가하늘\n다은혜\n없는사람');
  await expect(page.locator('.lk.ok')).toContainText('가하늘');
  await expect(page.locator('.lk.warn')).toContainText('동명이인 2명');
  await expect(page.locator('.lk.no')).toContainText('없는사람');
  await page.selectOption('select[data-lk="다은혜"]', 'm_20050505_다은혜');
  await page.click('#eSave');
  await expect(page.locator('.m')).toHaveCount(3);
  let demo = await page.evaluate(() => JSON.parse(localStorage.getItem('demo')));
  const g = Object.values(demo.groups).find(x => x.order === 1);
  expect(g.members).toEqual([
    { name: '가하늘', isNew: false, mid: 'm_19960707_가하늘' },
    { name: '다은혜05', isNew: false, mid: 'm_20050505_다은혜' },              // 동명이인은 생년 두 자리를 붙여 저장
    { name: '없는사람', isNew: false },
  ]);
  // 다시 열면 고른 사람이 그대로 선택돼 있다
  await page.click('#edit');
  await expect(page.locator('.lk.ok')).toContainText(['가하늘', '다은혜05']);   // 다시 열면 '다은혜05'로 바로 연결돼 있음
  await page.click('#eCancel');
  // 제출하면 이름 → 교인 id 가 함께 저장된다
  await page.click('.m[data-n="가하늘"]');
  await page.click('.m[data-n="다은혜05"]');
  await page.click('#submit');
  await expect(page.locator('.gp[aria-pressed=true]')).toContainText('제출됨');
  demo = await page.evaluate(() => JSON.parse(localStorage.getItem('demo')));
  const rec = Object.values(demo.att)[0];
  expect(rec.ids).toEqual({ 가하늘: 'm_19960707_가하늘', 다은혜05: 'm_20050505_다은혜' });
});

test('보기·목자 권한은 연락처(전화번호)를 읽을 수 없다', async ({ page }) => {
  await seed(page, { members: FAKE_MEMBERS, contacts: { m_19960707_가하늘: { phone: '010-9999-1111' } } });
  for (const pw of [EDIT_PW, VIEW_PW]) {
    await page.goto('/');
    await login(page, pw);
    await expect(page.locator('#v-dashboard')).toBeVisible();
    for (const h of ['#dashboard', '#check', '#welcome']) {
      await page.goto('/' + h);
      expect(await page.locator('body').innerText()).not.toContain('010-9999-1111');
    }
    const err = await page.evaluate(async () => { try { await window.__store.getContact('m_19960707_가하늘'); return 'read'; } catch (e) { return e.code; } });
    expect(err).toBe('permission-denied');
    await page.evaluate(() => window.__store.logout());
  }
});

/* ---------- 새가족팀 페이지 ---------- */
const FAKE_CONTACTS = { m_19960707_가하늘: { phone: '010-1234-5678', address: '가짜시 가짜동 1', birth: '1996-07-07', memo: '' } };

test('목자에게는 새가족 탭이 보이지만 안내만 뜨고, 검색·등록은 못 한다', async ({ page }) => {
  await seed(page, { members: FAKE_MEMBERS, contacts: FAKE_CONTACTS });
  await login(page, EDIT_PW);
  await expect(page.locator('#tabWelcome')).toBeVisible();
  await page.click('#tabWelcome');
  await expect(page.locator('#welcomeBody')).toContainText('목자로 들어오셨어요');
  await expect(page.locator('#welcomeBody')).toContainText('새가족팀 비밀번호');
  await expect(page.locator('#ws')).toHaveCount(0);
  await expect(page.locator('#wRegBtn')).toHaveCount(0);
  await expect(page.locator('#welcomeBody')).not.toContainText('010-');   // 연락처가 새지 않음
  await page.click('#lo3');
  await expect(page.locator('#v-login')).toBeVisible();
});

test('보기 권한에는 새가족 탭이 없다', async ({ page }) => {
  await page.goto('/');
  await login(page, VIEW_PW);
  await expect(page.locator('#tabWelcome')).toBeHidden();
  await page.goto('/#welcome');
  await expect(page.locator('#welcomeBody')).toContainText('새가족팀 전용');
  await expect(page.locator('#ws')).toHaveCount(0);
});

test('새가족팀: 이름 검색 → 출석 → 취소, 인원 수가 바로 바뀐다', async ({ page }) => {
  await seed(page, { members: FAKE_MEMBERS, contacts: FAKE_CONTACTS });
  await login(page, NF_PW);
  await expect(page.locator('#tabWelcome')).toBeVisible();
  await page.click('#tabWelcome');
  await page.fill('#ws', '은혜');
  await expect(page.locator('#wRes .wr')).toHaveCount(2);                     // 동명이인 둘 다, 출생연도로 구분
  await expect(page.locator('#wRes')).toContainText('01년생');
  await expect(page.locator('#wRes')).toContainText('05년생');
  await page.click('#wRes [data-chk="m_20050505_다은혜"]');
  await expect(page.locator('#wN')).toHaveText('1');
  await expect(page.locator('#wChk')).toContainText('다은혜');
  await page.click('#wChk [data-chk="m_20050505_다은혜"]');                  // 취소 → 확인 창
  await expect(page.locator('.cfm')).toContainText('정말 취소하시겠습니까?');
  await page.click('#cfmY');                                                 // 네
  await expect(page.locator('.cfm')).toHaveCount(0);
  await expect(page.locator('#wN')).toHaveText('0');
  await page.fill('#ws', '없는이름');
  await expect(page.locator('#wRes')).toContainText('새가족 등록');
});

test('새가족팀: 이름을 누르면 전화번호(바로 걸기)·주소가 보인다', async ({ page }) => {
  await seed(page, { members: FAKE_MEMBERS, contacts: FAKE_CONTACTS });
  await login(page, NF_PW);
  await page.goto('/#welcome');
  await page.fill('#ws', '가하늘');
  await page.click('#wRes [data-card="m_19960707_가하늘"]');
  await expect(page.locator('#wCard a.tel')).toHaveAttribute('href', 'tel:01012345678');
  await expect(page.locator('#wCard')).toContainText('가짜시 가짜동 1');
});

test('새가족 등록: 전화번호 필수, 등록하면 명단·연락처에 저장되고 오늘 출석도 체크, 중복 등록은 막힘', async ({ page }) => {
  await seed(page, { members: FAKE_MEMBERS });
  await login(page, NF_PW);
  await page.goto('/#welcome');
  await page.click('#wRegBtn');
  await page.fill('#rName', '신소망');
  await page.fill('#rBirth', '2003-04-05');
  await page.click('#rSave');
  await expect(page.locator('#rMsg')).toContainText('전화번호');
  await page.fill('#rPhone', '1055556666');                                   // 앞 0 없이 써도
  await page.fill('#rAddr', '가짜구 가짜로 2');
  await page.click('#rSave');
  await expect(page.locator('#wN')).toHaveText('1');
  const demo = await page.evaluate(() => JSON.parse(localStorage.getItem('demo')));
  expect(demo.members['m_20030405_신소망']).toMatchObject({ name: '신소망', birthYear: 2003, isNew: true, status: 'active' });
  expect(demo.members['m_20030405_신소망'].phone).toBeUndefined();          // 모두가 보는 명단엔 전화번호 없음
  expect(demo.contacts['m_20030405_신소망']).toMatchObject({ phone: '010-5555-6666', address: '가짜구 가짜로 2', birth: '2003-04-05' });
  // 같은 사람 다시 등록 → 막힘
  await page.click('#wRegBtn');
  await page.fill('#rName', '신소망');
  await page.fill('#rBirth', '2003-04-05');
  await page.fill('#rPhone', '010-5555-6666');
  await page.click('#rSave');
  await expect(page.locator('#rMsg')).toContainText('이미 등록된');
});

test('새가족팀: 지난 연도는 출석 체크·등록을 할 수 없다', async ({ page }) => {
  await seed(page, { members: FAKE_MEMBERS });
  await login(page, NF_PW);
  await page.fill('#date', '2025-11-30');
  await page.goto('/#welcome');
  await expect(page.locator('#welcomeBody')).toContainText('지난 연도');
  await expect(page.locator('#wRegBtn')).toHaveCount(0);
  await page.fill('#ws', '가하늘');
  await expect(page.locator('#wRes [data-chk]')).toHaveCount(0);
});

/* ---------- 대조 ---------- */
async function seedRecon(page) {
  await page.goto('/');
  const d = await page.inputValue('#date');
  const M = { ...FAKE_MEMBERS,
    m_19990101_나목원: { name: '나목원', birthYear: 1999, status: 'active' },
    m_20000101_라목원: { name: '라목원', birthYear: 2000, status: 'active' },
    m_20060101_신입: { name: '신입', birthYear: 2006, status: 'active', isNew: true } };
  const groups = {
    '2026_g01': { id: '2026_g01', year: 2026, name: '가목장', order: 1, members: [
      { name: '가하늘', mid: 'm_19960707_가하늘' }, { name: '다은혜', mid: 'm_20050505_다은혜' },
      { name: '나목원', mid: 'm_19990101_나목원' }, { name: '연결안됨' }] },
    '2026_g02': { id: '2026_g02', year: 2026, name: '라목장', order: 2, members: [{ name: '라목원', mid: 'm_20000101_라목원' }] },
  };
  const att = { [`${d}_2026_g01`]: { date: d, gid: '2026_g01', groupName: '가목장', present: ['가하늘', '나목원'], worship: ['연결안됨'], absent: ['다은혜'],
    ids: { 가하늘: 'm_19960707_가하늘', 나목원: 'm_19990101_나목원', 다은혜: 'm_20050505_다은혜' } } };
  const ck = (name) => ({ name, at: '2026-01-01T00:00:00Z' });
  const welcome = { [d]: { date: d, checked: { m_19960707_가하늘: ck('가하늘'), m_20050505_다은혜: ck('다은혜'), m_20060101_신입: ck('신입'), m_20000101_라목원: ck('라목원') } } };
  await page.evaluate((x) => localStorage.setItem('demo', JSON.stringify(x)), { members: M, groups, att, welcome });
  await page.reload();
}

test('대조: 일치·목자 쪽 누락·새가족팀 쪽 누락·목장 없음·미제출·연결 안 됨을 나눠 보여 준다 (동명이인은 id로 구분)', async ({ page }) => {
  await seedRecon(page);
  await login(page, NF_PW);
  await page.goto('/#welcome');
  await page.click('#wTabR');
  const R = page.locator('#wRecon');
  await expect(R).toBeVisible();
  await expect(R.locator('.big')).toHaveCount(0);                            // 공식 출석 칸 없음
  await expect(R).not.toContainText('양쪽 일치');                            // 양쪽 일치 칸 없음
  await expect(R).toContainText('목자 쪽 누락1명');
  const sec = async (title) => (await R.locator(`h3:has-text("${title}") + p + .chips`).innerText()).replace(/\s+/g, ' ');
  expect(await sec('목자 쪽 누락')).toContain('다은혜');                       // 새가족팀 O, 목자 X
  expect(await sec('새가족팀 쪽 누락')).toContain('나목원');                   // 목자 O, 새가족팀 없음
  expect(await sec('목장 미제출')).toContain('라목원');
  expect(await sec('목장 없음')).toContain('신입');
  expect(await sec('교인 명단과 연결 안 됨')).toContain('연결안됨');
  await expect(R).toContainText('불일치 목장: 가목장 2명');
});

test('대시보드 큰 숫자는 공식 출석(목자 체크 + 새가족팀 체크, 한 곳이라도)이다', async ({ page }) => {
  await seedRecon(page);
  await login(page, VIEW_PW);
  await expect(page.locator('#tTotal')).toContainText('6');
  await expect(page.locator('#tRate')).toContainText('목자 체크 3 · 새가족팀 체크 4');
});

for (const [who, pw] of [['보기', VIEW_PW], ['목자', EDIT_PW], ['새가족팀', NF_PW]]) {
  test(`대시보드(${who}): 불일치 목장은 빨간 테두리가 깜빡이고 "불일치 N명", 누르면 양쪽 누락 이름이 나온다`, async ({ page }) => {
    await seedRecon(page);
    await login(page, pw);
    const rows = page.locator('#rows .row');
    const ga = rows.filter({ hasText: '가목장' }), ra = rows.filter({ hasText: '라목장' });
    await expect(ga).toHaveClass(/\bmis\b/);
    await expect(ga.locator('.badge.mis')).toHaveText('불일치 2명');        // 목자 쪽 누락 1 + 새가족팀 쪽 누락 1
    await expect(ra).not.toHaveClass(/\bmis\b/);                          // 미제출 목장은 불일치가 아님
    expect(await ga.evaluate(e => getComputedStyle(e).animationName)).toBe('misBlink');
    await ga.locator('button[data-open]').click();
    const det = ga.locator('.detail');
    await expect(det).toContainText('불일치 2명');
    await expect(det.locator('p:has-text("목자 쪽 누락") + .chips')).toContainText('다은혜');
    await expect(det.locator('p:has-text("새가족팀 쪽 누락") + .chips')).toContainText('나목원');
  });
}

test('대시보드: 새가족팀이 그날 아무도 체크하지 않았으면 불일치 표시가 없다', async ({ page }) => {
  await seedRecon(page);
  const d = await page.inputValue('#date');
  await page.evaluate((d) => { const x = JSON.parse(localStorage.getItem('demo')); delete x.welcome[d]; localStorage.setItem('demo', JSON.stringify(x)); }, d);
  await page.reload();
  await login(page, VIEW_PW);
  await expect(page.locator('#rows .row').first()).toBeVisible();
  await expect(page.locator('#rows .row.mis')).toHaveCount(0);
  await expect(page.locator('.badge.mis')).toHaveCount(0);
});

test('대시보드: 동작 줄이기 설정이면 깜빡이지 않고 빨간 테두리만', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await seedRecon(page);
  await login(page, VIEW_PW);
  const ga = page.locator('#rows .row.mis').first();
  await expect(ga).toBeVisible();
  expect(await ga.evaluate(e => getComputedStyle(e).animationName)).toBe('none');
  expect(await ga.evaluate(e => getComputedStyle(e).borderTopWidth)).toBe('2px');
});

test('새가족 페이지: 위쪽 메뉴로 [출석 체크]와 [대조]를 따로 본다. 출석 체크 옆엔 숫자가 없고, 대조엔 불일치 수', async ({ page }) => {
  await seedRecon(page);
  await login(page, NF_PW);
  await page.goto('/#welcome');
  const tc = page.locator('#wTabC'), tr = page.locator('#wTabR');
  await expect(tc).toHaveText('출석 체크');                                   // 숫자 없음
  await expect(tc).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#ws')).toBeVisible();                            // 검색·오늘 체크한 사람 = 그대로
  await expect(page.locator('#wChk')).toBeVisible();
  await expect(page.locator('#wRecon')).toBeHidden();
  await expect(page.locator('#wMisN')).toHaveText('2');                       // 목자 쪽 1 + 새가족팀 쪽 1
  await tr.click();
  await expect(tr).toHaveAttribute('aria-selected', 'true');
  await expect(page.locator('#wRecon')).toBeVisible();
  await expect(page.locator('#ws')).toBeHidden();
  await page.evaluate(() => { location.hash = '#dashboard'; });
  await page.evaluate(() => { location.hash = '#welcome'; });
  await expect(page.locator('#wRecon')).toBeVisible();
  await tc.click();
  await expect(page.locator('#ws')).toBeVisible();
});

test('새가족팀 출석 취소: "정말 취소하시겠습니까?"에서 아니오·Esc·바깥 누르기는 그대로, 네일 때만 취소', async ({ page }) => {
  await seed(page, { members: FAKE_MEMBERS, contacts: FAKE_CONTACTS });
  await login(page, NF_PW);
  await page.click('#tabWelcome');
  await page.fill('#ws', '하늘');
  await page.click('#wRes [data-chk="m_19960707_가하늘"]');                   // 출석은 확인 없이 바로
  await expect(page.locator('.cfm')).toHaveCount(0);
  await expect(page.locator('#wN')).toHaveText('1');
  const cancel = () => page.click('#wChk [data-chk="m_19960707_가하늘"]');
  await cancel();
  await expect(page.locator('.cfm [role=alertdialog]')).toContainText('가하늘 출석');
  await expect(page.locator('#cfmN')).toBeFocused();                          // 기본은 아니오
  await page.click('#cfmN');
  await expect(page.locator('.cfm')).toHaveCount(0);
  await expect(page.locator('#wN')).toHaveText('1');
  await cancel(); await page.keyboard.press('Escape');
  await expect(page.locator('#wN')).toHaveText('1');
  await cancel(); await page.keyboard.press('Enter');                         // 엔터 = 아니오(포커스)
  await expect(page.locator('#wN')).toHaveText('1');
  await cancel(); await page.mouse.click(5, 5);                               // 바깥
  await expect(page.locator('.cfm')).toHaveCount(0);
  await expect(page.locator('#wN')).toHaveText('1');
  await page.click('#wRes [data-chk="m_19960707_가하늘"]');                   // 검색 결과의 취소도 똑같이
  await page.click('#cfmY');
  await expect(page.locator('#wN')).toHaveText('0');
});

/* ---------- 실수로 만든 빈 '1목장'~'13목장' 막기·숨기기 ---------- */
test('목장 13개 만들기: "정말 만들까요?"에서 아니오면 아무것도 안 만든다', async ({ page }) => {
  await page.goto('/');
  await login(page, EDIT_PW);
  await page.goto('/#check');
  await page.click('#make13');
  await expect(page.locator('.cfm')).toContainText('목장 13개를 새로 만들까요?');
  await page.click('#cfmN');
  await expect(page.locator('.gp')).toHaveCount(0);
  await expect(page.locator('#make13')).toBeVisible();
});

const LEG = { g01: { id: 'g01', name: '소망길', leader: '소망길', order: 1, members: [{ name: '가하늘' }] },
  g02: { id: 'g02', name: '은혜길', leader: '은혜길', order: 2, members: [{ name: '나목원' }] } };
const strayGroups = () => { const o = { ...LEG }; for (let i = 1; i <= 13; i++) { const id = '2026_g' + String(i).padStart(2, '0'); o[id] = { id, year: 2026, name: i + '목장', leader: '', members: [], order: i }; } return o; };

test('실수로 생긴 빈 "1목장"~"13목장"(예전 2026 목장이 있을 때)은 출석체크·대시보드에 안 보인다', async ({ page }) => {
  await seed(page, { groups: strayGroups() });
  await login(page, EDIT_PW);
  await page.goto('/#check');
  await expect(page.locator('.gp')).toHaveText(['소망길소망길', '은혜길은혜길']);   // 목장 이름 + 목자
  await page.goto('/#dashboard');
  await expect(page.locator('#rows .row')).toHaveCount(2);
  await expect(page.locator('#rows')).not.toContainText('1목장');
});

test('빈 기본 목장도 이름·목자·명단 중 하나라도 있으면 보이고, 예전 목장이 없는 해(새해 첫 만들기)는 모두 보인다', async ({ page }) => {
  const g = strayGroups();
  g['2026_g03'] = { ...g['2026_g03'], members: [{ name: '다은혜' }] };   // 명단이 있으면 보임
  g['2026_g04'] = { ...g['2026_g04'], name: '새목자' };                   // 이름을 바꾸면 보임
  await seed(page, { groups: g });
  await login(page, EDIT_PW);
  await page.goto('/#check');
  await expect(page.locator('.gp')).toHaveText(['소망길소망길', '은혜길은혜길', '3목장', '새목자']);
});

test('새해(2027) 처음 만든 "1목장"~"13목장"은 숨기지 않는다', async ({ page }) => {
  const g = {}; for (let i = 1; i <= 13; i++) { const id = '2027_g' + String(i).padStart(2, '0'); g[id] = { id, year: 2027, name: i + '목장', leader: '', members: [], order: i }; }
  await page.clock.install({ time: new Date('2027-01-03T10:00:00+09:00') });
  await seed(page, { groups: { ...LEG, ...g } });
  await login(page, EDIT_PW);
  await page.goto('/#check');
  await expect(page.locator('#date')).toHaveValue('2027-01-03');
  await expect(page.locator('.gp')).toHaveCount(13);
});

/* ---------- 보고 탭 없음 · 미래 날짜 막기 ---------- */
test('웹앱에는 보고 탭이 없다 (분기 통계는 구글 시트에서)', async ({ page }) => {
  await page.goto('/');
  await login(page, NF_PW);
  await expect(page.locator('.tabs a')).toHaveText(['대시보드', '출석체크', '새가족']);
  await expect(page.locator('#v-report')).toHaveCount(0);
});

test('미래 날짜는 고를 수 없다: 달력 최대값은 오늘, ▶는 흐리게 막히고, 직접 넣어도 오늘로 돌아온다', async ({ page }) => {
  await page.goto('/');
  await login(page, EDIT_PW);
  const today = await page.evaluate(() => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10));
  await expect(page.locator('#date')).toHaveAttribute('max', today);
  await expect(page.locator('#next')).toBeDisabled();                       // 이번 주일에서 다음 주일은 미래
  expect(await page.locator('#next').evaluate(e => getComputedStyle(e).opacity)).toBe('0.3');   // 옅게
  await page.click('#prev');
  await expect(page.locator('#next')).toBeEnabled();                        // 지난주에선 다음 주로 갈 수 있음
  await page.fill('#date', '2099-01-04');
  await expect(page.locator('#toast')).toContainText('미래 날짜');
  await expect(page.locator('#date')).toHaveValue(today);
});

test('새가족 등록: 등록한 날을 따로 넣을 수 있고(기본 오늘), 미래·처음 온 날보다 앞은 안 된다', async ({ page }) => {
  await seed(page, { members: FAKE_MEMBERS });
  await login(page, NF_PW);
  await page.goto('/#welcome');
  const today = await page.evaluate(() => new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10));
  await page.click('#wRegBtn');
  await expect(page.locator('#rReg')).toHaveValue(today);
  await expect(page.locator('#rReg')).toHaveAttribute('max', today);
  await expect(page.locator('#rFirst')).toHaveAttribute('max', today);
  await page.fill('#rName', '나등록');
  await page.fill('#rBirth', '2004-02-03');
  await page.fill('#rPhone', '010-1111-2222');
  await page.fill('#rFirst', '2026-11-15');
  await page.fill('#rReg', '2026-11-08');
  await page.click('#rSave');
  await expect(page.locator('#rMsg')).toContainText('처음 온 날과 같거나 그 뒤');
  await page.fill('#rReg', '2026-11-16');
  await page.click('#rSave');
  await expect(page.locator('#wRegBox .panel')).toHaveCount(0);
  const demo = await page.evaluate(() => JSON.parse(localStorage.getItem('demo')));
  expect(demo.members['m_20040203_나등록']).toMatchObject({ firstVisit: '2026-11-15', registeredAt: '2026-11-16', isNew: true });
});

test('새가족 등록·출석 체크도 구글 시트에 업데이트 신호를 보낸다', async ({ page, request }) => {
  await seed(page, { members: FAKE_MEMBERS });
  await request.get('/__reset');
  await login(page, NF_PW);
  await page.goto('/#welcome');
  await page.fill('#ws', '가하늘');
  await page.click('#wRes [data-chk="m_19960707_가하늘"]');
  await page.waitForTimeout(3600);
  expect(Number(await (await request.get('/__pings')).text())).toBeGreaterThanOrEqual(1);
});

/* ---------- 보안 ---------- */
test('보안 정책(CSP)이 있고, 앱의 모든 화면이 정책 위반 없이 동작한다', async ({ page }) => {
  const violations = [];
  await page.addInitScript(() => { document.addEventListener('securitypolicyviolation', (e) => { (window.__csp = window.__csp || []).push(e.violatedDirective + ' ' + e.blockedURI); }); });
  await seed(page, { members: FAKE_MEMBERS, contacts: FAKE_CONTACTS });
  expect(await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content')).toContain("object-src 'none'");
  await login(page, NF_PW);
  for (const h of ['#dashboard', '#welcome', '#check']) { await page.goto('/' + h); await page.waitForTimeout(150); }
  await page.fill('#date', await page.inputValue('#date'));
  violations.push(...((await page.evaluate(() => window.__csp)) || []).filter(v => !v.includes('fonts.g')));   // 테스트 환경은 글꼴 서버 접속이 막혀 있어 제외
  expect(violations).toEqual([]);
  // 바깥 주소로 데이터를 보내는 시도는 막힌다
  const blocked = await page.evaluate(async () => { try { await fetch('https://example.com/steal'); return 'sent'; } catch (e) { return 'blocked'; } });
  expect(blocked).toBe('blocked');
});

test('동명이인 표시: 이름 뒤에 생년 두 자리 (새가족 검색·체크 명단·연락처), 목자가 "다은혜01"로 적어도 바로 연결', async ({ page }) => {
  await seed(page, { members: FAKE_MEMBERS });
  await login(page, NF_PW);
  await page.goto('/#welcome');
  await page.fill('#ws', '은혜');
  await expect(page.locator('#wRes .wname b')).toHaveText(['다은혜01', '다은혜05']);
  await page.click('#wRes [data-chk="m_20010202_다은혜"]');
  await expect(page.locator('#wChk .wname b')).toHaveText(['다은혜01']);
  const demo = await page.evaluate(() => JSON.parse(localStorage.getItem('demo')));
  expect(Object.values(Object.values(demo.welcome)[0].checked)[0].name).toBe('다은혜01');   // 저장도 다은혜01
  await page.fill('#ws', '가하늘');
  await expect(page.locator('#wRes .wname b')).toHaveText(['가하늘']);                      // 한 명뿐인 이름은 그대로
  await page.evaluate(() => window.__store.logout());
  await login(page, EDIT_PW);
  await page.goto('/#check');
  await page.click('#make13');
  await page.click('#cfmY');                                                 // '정말 만들까요?' → 네
  await page.click('#edit');
  await page.fill('#em', '다은혜01');
  await expect(page.locator('.lk.ok')).toContainText('다은혜01');
});

/* ---------- 새가족 등록 → 회계팀 푸시 (새가족팀 휴대폰에서 바로) ---------- */
test('새가족 등록하면 회계팀 채널로 푸시(문구 그대로), 채널 설정이 없으면 안 보내고, 실패하면 안내', async ({ page, request }) => {
  await request.get('/__reset');
  await seed(page, { members: FAKE_MEMBERS, config: { notify: { newcomerTopic: 'fake-acct-topic' } } });
  await login(page, NF_PW);
  await page.goto('/#welcome');
  const reg = async (name, birth) => {
    await page.click('#wRegBtn');
    await page.fill('#rName', name); await page.fill('#rBirth', birth); await page.fill('#rPhone', '010-1234-0000');
    await page.click('#rSave');
  };
  await reg('신소망', '2003-04-05');
  await expect(page.locator('#toast')).toContainText('회계팀에 알렸어요');
  let pushes = await (await request.get('/__pushes')).json();
  expect(pushes.length).toBe(1);
  expect(pushes[0].topic).toBe('fake-acct-topic');
  expect(pushes[0].message).toMatch(/^기쁜 소식! 새가족이 등록했습니다. 헌금봉투를 새로 만들어주세요!/);
  expect(pushes[0].message).toContain('이름: 신소망');
  expect(pushes[0].message).not.toMatch(/010-/);                                   // 전화번호는 안 보냄
  await reg('다은혜', '2007-07-07');                                                // 동명이인이면 생년 두 자리
  await expect(page.locator('#toast')).toContainText('다은혜07');
  pushes = await (await request.get('/__pushes')).json();
  expect(pushes[1].message).toContain('이름: 다은혜07');
  await request.get('/__pushfail');                                                 // 푸시 서버 실패
  await reg('나실패', '2001-01-01');
  await expect(page.locator('#toast')).toContainText('회계팀 알림은 못 보냈어요', { timeout: 15000 });
  await request.get('/__pushfail');
});

test('새가족 알림 채널 설정은 새가족팀만 읽을 수 있다', async ({ page }) => {
  await seed(page, { config: { notify: { newcomerTopic: 'fake-acct-topic' } } });
  await login(page, EDIT_PW);
  const r = await page.evaluate(async () => { try { await window.__store.getNotify(); return 'read'; } catch (e) { return e.code; } });
  expect(r).toBe('permission-denied');
});

/* ---------- 교적: 재적 명단 · 상태 필터 · 여러 명 한꺼번에 · 사진 · 연도별 소속 ---------- */
const RM = {
  m_19960707_가하늘: { name: '가하늘', birthYear: 1996, status: 'active' },
  m_19990101_나목원: { name: '나목원', birthYear: 1999, status: 'active' },
  m_20000101_다미배: { name: '다미배', birthYear: 2000, status: 'active' },
  m_20010101_라장기: { name: '라장기', birthYear: 2001, status: 'break' },
  m_20020101_마졸업: { name: '마졸업', birthYear: 2002, status: 'left' },
  m_19980101_바목자: { name: '바목자', birthYear: 1998, status: 'active' },
};
const RG = {   // 2025: 가하늘은 소망길 목장 → 2026: 은혜길 목장
  '2025_g01': { id: '2025_g01', year: 2025, name: '소망길', leader: '', order: 1, members: [{ name: '가하늘', mid: 'm_19960707_가하늘' }] },
  g01: { id: 'g01', name: '은혜길', leader: '바목자', order: 1, members: [{ name: '가하늘', mid: 'm_19960707_가하늘' }, { name: '나목원' }] },
};
const TINY_PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==', 'base64');
async function openRoster(page) {
  await seed(page, { members: RM, groups: RG, contacts: FAKE_CONTACTS });
  await login(page, NF_PW);
  await page.goto('/#welcome');
  await page.click('#wTabM');
}
const rosterNames = (page) => page.locator('#mList .wname b');

test('교적: 처음엔 재적 명단, 장기결석자·졸업·미배정으로 나눠 보고 이름으로 찾는다', async ({ page }) => {
  await openRoster(page);
  await expect(page.locator('#mFilt [data-mf="active"]')).toHaveText('재적 4');
  await expect(page.locator('#mFilt [data-mf="break"]')).toHaveText('장기결석자 1');
  await expect(page.locator('#mFilt [data-mf="left"]')).toHaveText('졸업 1');
  await expect(page.locator('#mFilt [data-mf="none"]')).toHaveText(/목장 미배정 2$/);       // 다미배 + 라장기(졸업은 빼요)
  await expect(rosterNames(page)).toHaveText(['가하늘', '나목원', '다미배', '바목자']);
  await expect(page.locator('#mList')).toContainText('은혜길(목자)');                       // 목자는 자기 목장
  await page.click('#mFilt [data-mf="none"]');
  await expect(rosterNames(page)).toHaveText(['다미배', '라장기']);
  await page.click('#mFilt [data-mf="break"]');
  await expect(rosterNames(page)).toHaveText(['라장기']);
  await page.click('#mFilt [data-mf="active"]');
  await page.fill('#mq', '나목');
  await expect(rosterNames(page)).toHaveText(['나목원']);
});

test('교적: "여러 명 선택"은 교적에 없어요(목장 배치에 있어요). 한 사람 상태는 카드에서 바꿔요', async ({ page }) => {
  await openRoster(page);
  await expect(page.locator('#mSelBtn')).toHaveCount(0);
  await expect(page.locator('#mList [data-sel]')).toHaveCount(0);
});

test('교적 카드: 이름을 누르면 사진·상태·연도별 소속(2025 소망길 → 2026 은혜길), 사진 올리기·지우기', async ({ page }) => {
  await openRoster(page);
  await page.click('#mList [data-mcard="m_19960707_가하늘"]');
  const card = page.locator('#mCard');
  await expect(card).toContainText('재적');
  await expect(card.locator('[data-hist]')).toHaveText('2025 소망길2026 은혜길');
  await expect(card.locator('.ph0')).toHaveText('사진 없음');
  await card.locator('[data-pfile]').setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: TINY_PNG });
  await expect(card.locator('.photo img')).toHaveAttribute('src', /^data:image\/jpeg;base64,/);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('demo')).photos['m_19960707_가하늘'].data);
  expect(saved.startsWith('data:image/jpeg;base64,')).toBe(true);
  expect(saved.length).toBeLessThan(200000);
  await card.locator('[data-pdel]').click();
  await page.click('#cfmY');
  await expect(card.locator('.ph0')).toHaveText('사진 없음');
  await page.click('#mList [data-mcard="m_19980101_바목자"]');
  await expect(page.locator('#mCard [data-hist]')).toHaveText('2026 은혜길 (목자)');
});

test('교적·사진은 새가족팀만: 목자에게는 교적 칸이 없고, 사진은 읽을 수도 올릴 수도 없다', async ({ page }) => {
  await seed(page, { members: RM, groups: RG, photos: { m_19960707_가하늘: { data: 'data:image/jpeg;base64,AAAA' } } });
  await login(page, EDIT_PW);
  await page.goto('/#welcome');
  await expect(page.locator('#wTabM')).toHaveCount(0);
  const r = await page.evaluate(async () => {
    const out = [];
    for (const f of [() => window.__store.getPhoto('m_19960707_가하늘'), () => window.__store.setPhoto('m_19960707_가하늘', { data: '' }),
      () => window.__store.setStatuses([['m_19960707_가하늘', { name: '가하늘', status: 'left' }]])]) {
      try { await f(); out.push('ok'); } catch (e) { out.push(e.code); }
    }
    return out;
  });
  expect(r).toEqual(['permission-denied', 'permission-denied', 'permission-denied']);
});

/* ---------- 교적 (새가족팀): 재적 명단 · 장기결석자 · 여러 명 한꺼번에 · 사진 · 연도별 소속 ---------- */
const RM2 = {
  m_a: { name: '가하늘', birthYear: 1996, status: 'active' }, m_b: { name: '나목원', birthYear: 1999, status: 'active' },
  m_c: { name: '다쉼표', birthYear: 2000, status: 'break' }, m_d: { name: '라떠남', birthYear: 2001, status: 'left' },
  m_e: { name: '마목자', birthYear: 1995, status: 'active' }, m_f: { name: '바미배정', birthYear: 2002, status: 'active' },
};
const RG2 = { g01: { id: 'g01', name: '가목장', leader: '마목자', order: 1, members: [{ name: '가하늘', mid: 'm_a' }, { name: '나목원' }] },
  '2025_g01': { id: '2025_g01', year: 2025, name: '옛목장', order: 1, members: [{ name: '가하늘', mid: 'm_a' }] } };
const RC2 = { m_a: { phone: '010-1111-2222', address: '가짜시 1', birth: '1996-07-07', memo: '' } };
async function openRoster2(page) {
  await seed(page, { members: RM2, groups: RG2, contacts: RC2 });
  await login(page, NF_PW);
  await page.click('#tabWelcome');
  await page.click('#wTabM');
  await expect(page.locator('#wPaneM')).toBeVisible();
}
const rNames = (page) => page.locator('#mList .wname b').allTextContents();
const rDemo = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('demo')));

test('교적: 새가족팀은 [교적] 칸에서 재적 명단(기본)을 보고, 장기결석자·졸업·미배정으로 나눠 본다', async ({ page }) => {
  await openRoster2(page);
  await expect(page.locator('#mFilt [data-mf="active"]')).toHaveText('재적 4');
  await expect(page.locator('#mFilt [data-mf="break"]')).toHaveText('장기결석자 1');
  await expect(page.locator('#mFilt [data-mf="left"]')).toHaveText('졸업 1');
  await expect(page.locator('#mFilt [data-mf="none"]')).toHaveText('2026 목장 미배정 2');   // 바미배정 + 다쉼표 (목자·졸업은 빼요)
  expect(await rNames(page)).toEqual(['가하늘', '나목원', '마목자', '바미배정']);
  await expect(page.locator('#mList .wr', { hasText: '마목자' })).toContainText('가목장(목자)');
  await expect(page.locator('#mList .wr', { hasText: '바미배정' })).toContainText('목장 미배정');
  await page.click('#mFilt [data-mf="break"]');
  expect(await rNames(page)).toEqual(['다쉼표']);
  await expect(page.locator('#mList .badge.st-break')).toHaveText('장기결석자');
  await page.click('#mFilt [data-mf="none"]');
  expect(await rNames(page)).toEqual(['다쉼표', '바미배정']);
  await page.click('#mFilt [data-mf="active"]');
  await page.fill('#mq', '나');
  expect(await rNames(page)).toEqual(['나목원']);
});

test('교적: 이름을 누르면 카드(상태·연락처·연도별 소속), 사진 올리기·지우기', async ({ page }) => {
  await openRoster2(page);
  await page.click('#mList [data-mcard="m_a"]');
  const card = page.locator('#mCard');
  await expect(card).toContainText('재적');
  await expect(card.locator('a.tel')).toHaveAttribute('href', 'tel:01011112222');
  await expect(card.locator('[data-hist]')).toHaveText('2025 옛목장2026 가목장');      // 지난해 소속도 그대로
  await expect(card.locator('.ph0')).toHaveText('사진 없음');
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==', 'base64');
  await card.locator('[data-pfile]').setInputFiles({ name: 'a.png', mimeType: 'image/png', buffer: png });
  await expect(card.locator('.photo img')).toHaveAttribute('src', /^data:image\/jpeg;base64,/);
  expect((await rDemo(page)).photos.m_a.data).toMatch(/^data:image\/jpeg;base64,/);
  await card.locator('[data-pdel]').click();
  await page.click('#cfmY');
  await expect(card.locator('.ph0')).toHaveText('사진 없음');
  expect((await rDemo(page)).photos.m_a.data).toBe('');
  await card.locator('summary').click();
  await card.locator('#cStatus').selectOption('left');
  await card.locator('#cSave').click();
  await expect(page.locator('#toast')).toHaveText('저장했어요');
  expect((await rDemo(page)).members.m_a.status).toBe('left');
});

test('교적·사진은 새가족팀만: 목자·보기 권한은 사진을 읽거나 올릴 수 없고, 상태 일괄 변경도 막힌다', async ({ page }) => {
  for (const pw of [EDIT_PW, VIEW_PW]) {
    await seed(page, { members: RM2, groups: RG2, photos: { m_a: { data: 'data:image/jpeg;base64,AAAA', updatedAt: '' } } });
    await login(page, pw);
    const r = await page.evaluate(async () => {
      const out = [];
      for (const f of [() => window.__store.getPhoto('m_a'), () => window.__store.setPhoto('m_a', { data: '', updatedAt: '' }), () => window.__store.setStatuses([['m_a', { name: '가하늘', status: 'break' }]])]) {
        try { await f(); out.push('ok'); } catch (e) { out.push(e.code); }
      }
      return out;
    });
    expect(r).toEqual(['permission-denied', 'permission-denied', 'permission-denied']);
    await expect(page.locator('#wTabM')).toHaveCount(0);
  }
});

test('새가족 검색 목록에도 상태가 "장기결석자"·"졸업"으로 보인다', async ({ page }) => {
  await openRoster2(page);
  await page.click('#wTabC');
  await page.fill('#ws', '다쉼');
  await expect(page.locator('#wRes')).toContainText('장기결석자');
});

/* ---------- 월별 생일자 (새가족팀): 목장별, 케이크 필요한 목장 수, 이미지 저장 ---------- */
test('생일: 달마다 목장별 생일자(재적만)와 케이크 필요한 목장 수, ◀▶로 달 바꾸기, 이미지로 저장', async ({ page }) => {
  const M = { a: { name: '가하늘', birthYear: 1996 }, b: { name: '나목원', birthYear: 1999 }, c: { name: '다쉼표', birthYear: 2000, status: 'break' },
    d: { name: '라목자', birthYear: 1995 }, e: { name: '마미배정', birthYear: 2002 }, f: { name: '바이월', birthYear: 2001 }, g: { name: '사생일없음' } };
  const C = { a: { birth: '1996-01-15' }, b: { birth: '1999-01-03' }, c: { birth: '2000-01-09' }, d: { birth: '1995-01-20' }, e: { birth: '2002-01-28' }, f: { birth: '2001-02-02' } };
  const G = { g01: { id: 'g01', name: '가목장', leader: '', order: 1, members: [{ name: '가하늘', mid: 'a' }, { name: '나목원', mid: 'b' }] },
    g02: { id: 'g02', name: '라목장', leader: '라목자', order: 2, members: [] } };
  await page.clock.install({ time: new Date('2026-01-10T10:00:00+09:00') });
  await seed(page, { members: M, contacts: C, groups: G });
  await login(page, NF_PW);
  await page.click('#tabWelcome');
  await page.click('#wTabB');
  await expect(page.locator('#bTitle')).toHaveText('1월 생일자');
  await expect(page.locator('#bTotal')).toHaveText('4명');                  // 다쉼표(장기결석자)는 빼요
  await expect(page.locator('#bCakes')).toHaveText('2곳');                  // 가목장·라목장 (미배정은 목장이 아니라 안 셈)
  const grp = page.locator('.bgrp');
  await expect(grp.locator('h3')).toHaveText(['가목장 2명', '라목장 1명', '목장 미배정 1명']);
  await expect(grp.nth(0).locator('.chip')).toHaveText(['1/3 나목원', '1/15 가하늘']);   // 날짜순
  await expect(grp.nth(1).locator('.chip')).toHaveText(['1/20 라목자']);              // 목자 생일은 자기 목장 케이크
  await expect(page.locator('#bBody')).toContainText('생일 정보가 없는 재적 1명');
  await page.click('#bNext');
  await expect(page.locator('#bTitle')).toHaveText('2월 생일자');
  await expect(page.locator('#bTotal')).toHaveText('1명');
  await expect(page.locator('#bCakes')).toHaveText('0곳');
  await page.click('#bPrev');
  const dl = page.waitForEvent('download');
  await page.click('#bSave');
  const file = await dl;
  expect(file.suggestedFilename()).toBe('birthday-2026-01.png');
  const buf = readFileSync(await file.path());
  expect(buf.slice(1, 4).toString()).toBe('PNG');
});

test('생일 칸은 새가족팀만 (생년월일은 새가족팀만 읽을 수 있어요)', async ({ page }) => {
  await seed(page, { members: { a: { name: '가하늘' } }, contacts: { a: { birth: '1996-01-15' } } });
  await login(page, EDIT_PW);
  const r = await page.evaluate(async () => { try { await window.__store.getContacts(); return 'ok'; } catch (e) { return e.code; } });
  expect(r).toBe('permission-denied');
  await expect(page.locator('#wTabB')).toHaveCount(0);
});

/* ---------- 목원 정보 (목자): 군입대·제대·결혼 날짜, 메모 ---------- */
const NM = { a: { name: '가하늘', birthYear: 1996 }, b: { name: '나목원', birthYear: 1999 } };
const NG = { g01: { id: 'g01', name: '소망길', leader: '소망길', order: 1, members: [{ name: '가하늘', mid: 'a' }, { name: '나목원' }, { name: '다연결안됨' }] } };
test('목원 정보: 목자가 [목원 정보]에서 군입대·제대·결혼 날짜와 메모를 적고 저장, 배지로 보인다', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-27T10:00:00+09:00') });
  await seed(page, { members: NM, groups: NG });
  await login(page, EDIT_PW);
  await page.goto('/#check');
  await page.click('#cTabI');
  await expect(page.locator('#nList .wname')).toHaveCount(3);
  await expect(page.locator('#nList .wname').nth(2)).toBeDisabled();                     // 교인 명단과 연결 안 된 사람
  await page.click('#nList [data-nopen="a"]');
  await page.fill('#nEn', '2026-12-01');
  await page.fill('#nDi', '2026-11-01');
  await page.click('#nSave');
  await expect(page.locator('#nMsg')).toHaveText('제대일이 입대일보다 앞이에요');
  await page.fill('#nDi', '2028-06-01');
  await page.fill('#nMa', '2026-05-09');
  await page.fill('#nMemo', '가하늘 장기결석 사유: 군 복무');
  await page.click('#nSave');
  await expect(page.locator('#toast')).toHaveText('저장했어요');
  const d = await page.evaluate(() => JSON.parse(localStorage.getItem('demo')).notes.a);
  expect([d.enlist, d.discharge, d.married, d.memo]).toEqual(['2026-12-01', '2028-06-01', '2026-05-09', '가하늘 장기결석 사유: 군 복무']);
  const row = page.locator('#nList [data-nopen="a"]');
  await expect(row).toContainText('군 복무 중 · 2028.06.01 제대');
  await expect(row).toContainText('2026.05.09 결혼');
  await expect(row).toContainText('가하늘 장기결석 사유: 군 복무');
  // 나목원은 하나뿐인 이름이라 자동 연결 → 적을 수 있어요
  await expect(page.locator('#nList [data-nopen="b"]')).toBeEnabled();
  await page.click('#cTabC');
  await expect(page.locator('.members .m')).toHaveCount(3);                               // 출석 체크 화면으로 돌아옴
});

test('목원 정보: 새가족팀 교인 카드에도 보이고, 보기 권한은 적을 수 없다', async ({ page }) => {
  await seed(page, { members: NM, groups: NG, notes: { a: { enlist: '2026-03-02', discharge: '', married: '', memo: '가하늘 장기결석 사유: 군 복무', updatedAt: '' } } });
  await login(page, NF_PW);
  await page.click('#tabWelcome'); await page.click('#wTabM');
  await page.click('#mList [data-mcard="a"]');
  await expect(page.locator('#mCard')).toContainText('군입대');
  await expect(page.locator('#mCard')).toContainText('가하늘 장기결석 사유: 군 복무');
  await seed(page, { members: NM, groups: NG });
  await login(page, VIEW_PW);
  const r = await page.evaluate(async () => { try { await window.__store.setNote('a', { memo: 'x' }); return 'ok'; } catch (e) { return e.code; } });
  expect(r).toBe('permission-denied');
});

test('교인 카드 사진: 앱에서 올린 사진이 없으면 "메인" 시트 사진(주소)을 보여 준다', async ({ page }) => {
  await seed(page, { members: { a: { name: '가하늘' } }, contacts: { a: { phone: '010-1111-2222' } }, photos: { a: { data: '', url: 'https://lh3.googleusercontent.com/fake-photo', updatedAt: '' } } });
  await page.route('https://lh3.googleusercontent.com/**', r => r.fulfill({ status: 200, contentType: 'image/png', body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') }));
  await login(page, NF_PW);
  await page.click('#tabWelcome'); await page.click('#wTabM');
  await page.click('#mList [data-mcard="a"]');
  await expect(page.locator('#mCard .photo img')).toHaveAttribute('src', 'https://lh3.googleusercontent.com/fake-photo');
  await expect(page.locator('#mCard')).not.toContainText('본인 동의');
});

/* ---------- 목원 정보: 성별에 따라 (남: 군입대·제대·결혼, 여: 결혼만) · 괄호 붙은 이름도 연결 ---------- */
test('목원 정보: 여자는 결혼 날짜만, 남자·성별 모름은 군입대·제대도 보여요. "나하늘(군)"처럼 괄호가 붙어도 연결돼요', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-27T10:00:00+09:00') });
  const ms = { a: { name: '가하늘', gender: '남' }, b: { name: '나결혼', gender: '여' }, c: { name: '다모름' }, d: { name: '라군인', gender: '남' } };
  const gs = { g01: { id: 'g01', year: 2026, name: '소망길', leader: '소망길', order: 1, members: [{ name: '가하늘' }, { name: '나결혼' }, { name: '다모름' }, { name: '라군인(군)' }] } };
  await seed(page, { members: ms, groups: gs, notes: { b: { enlist: '', discharge: '', married: '2026-05-09', memo: '' } } });
  await login(page, EDIT_PW);
  await page.goto('/#check');
  await page.click('#cTabI');
  await expect(page.locator('#nList .wname')).toHaveCount(4);
  await expect(page.locator('#nList [data-nopen="d"]')).toBeEnabled();                    // 괄호 메모가 붙어도 연결
  await page.click('#nList [data-nopen="b"]');
  await expect(page.locator('#nEn')).toHaveCount(0);
  await expect(page.locator('#nDi')).toHaveCount(0);
  await expect(page.locator('#nMa')).toHaveValue('2026-05-09');
  await page.fill('#nMemo', '가짜 메모');
  await page.click('#nSave');
  await expect(page.locator('#toast')).toHaveText('저장했어요');
  const b = await page.evaluate(() => JSON.parse(localStorage.getItem('demo')).notes.b);
  expect([b.enlist, b.discharge, b.married, b.memo]).toEqual(['', '', '2026-05-09', '가짜 메모']);
  await page.click('#nList [data-nopen="a"]');
  await expect(page.locator('#nEn')).toBeVisible();
  await expect(page.locator('#nDi')).toBeVisible();
  await page.click('#nCancel');
  await page.click('#nList [data-nopen="c"]');
  await expect(page.locator('#nEn')).toBeVisible();                                       // 성별을 모르면 모두
});

/* ---------- 목장 배치 (새가족팀) ---------- */
const PM = { a: { name: '가하늘' }, b: { name: '나미배정' }, c: { name: '다쉼표', status: 'break' }, d: { name: '라졸업', status: 'left' }, l: { name: '마목자' }, e: { name: '바은혜' } };
const PG = { '2026_g01': { id: '2026_g01', year: 2026, name: '소망길', leader: '마목자', order: 1, members: [{ name: '가하늘', mid: 'a' }] },
  '2026_g02': { id: '2026_g02', year: 2026, name: '은혜길', leader: '', order: 2, members: [{ name: '바은혜' }] } };
async function openPlace(page, data = {}) {
  await page.clock.install({ time: new Date('2026-12-27T10:00:00+09:00') });
  await seed(page, { members: PM, groups: PG, ...data });
  await login(page, NF_PW);
  await page.goto('/#welcome');
  await page.click('#wTabP');
}
const demoGroups = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('demo')).groups);
test('목장 배치: 미배정(재적·장기결석자, 목자·졸업 빼고)을 보고, 이름을 눌러 목장으로 옮겨요', async ({ page }) => {
  await openPlace(page);
  await expect(page.locator('#pBody h3').first()).toContainText('미배정');
  const un = page.locator('#pBody .panel').first().locator('.pchip');
  await expect(un).toHaveText(['나미배정', '다쉼표 장기결석']);                             // 가나다순, 목자·이미 배치·졸업은 없어요
  await page.click('[data-pp="b"]');
  await expect(page.locator('#pMove')).toContainText('나미배정');
  await page.selectOption('#pTo', '2026_g02');
  await page.click('#pGo');
  await expect(page.locator('#toast')).toHaveText('나미배정 → 은혜길');
  const g = await demoGroups(page);
  expect(g['2026_g02'].members).toEqual([{ name: '바은혜' }, { name: '나미배정', mid: 'b' }]);
  await expect(page.locator('#pBody .panel').first().locator('.pchip')).toHaveText(['다쉼표 장기결석']);
});

test('목장 배치: 연중에 다른 목장으로 옮기면 원래 목장 명단에서 빠지고(지난 출석 기록은 그대로), 미배정으로도 보낼 수 있어요', async ({ page }) => {
  const att = { '2026-12-20_2026_g01': { date: '2026-12-20', gid: '2026_g01', groupName: '소망길', present: ['가하늘'], worship: [], absent: [] } };
  await openPlace(page, { att });
  await page.click('[data-pp="a"]');
  await page.selectOption('#pTo', '2026_g02');
  await page.click('#pGo');
  await expect(page.locator('#toast')).toHaveText('가하늘 → 은혜길');
  let g = await demoGroups(page);
  expect(g['2026_g01'].members).toEqual([]);
  expect(g['2026_g02'].members.map(m => m.name)).toEqual(['바은혜', '가하늘']);
  const a = await page.evaluate(() => JSON.parse(localStorage.getItem('demo')).att['2026-12-20_2026_g01']);
  expect(a.present).toEqual(['가하늘']);                                                    // 지난 기록은 그때 목장 그대로
  await page.click('[data-pp="a"]');
  await page.click('#pOut');
  g = await demoGroups(page);
  expect(g['2026_g02'].members.map(m => m.name)).toEqual(['바은혜']);
  await expect(page.locator('#pBody .panel').first().locator('.pchip')).toContainText(['가하늘']);
});

test('목장 배치: 다음 해(2027) 목장은 올해 목장을 그대로 복사해서 미리 짜고, 목장 이름을 바꿔요. 올해 목장은 그대로', async ({ page }) => {
  await openPlace(page);
  await page.click('[data-py="2027"]');
  await expect(page.locator('#pBody .empty')).toContainText('2027년 목장이 아직 없어요');
  await page.click('#pCopy');
  await page.click('#cfmY');
  await expect(page.locator('#toast')).toHaveText('2027년 목장 2개를 만들었어요');
  let g = await demoGroups(page);
  expect(g['2027_g01']).toMatchObject({ year: 2027, name: '소망길', leader: '마목자', members: [{ name: '가하늘', mid: 'a' }] });
  expect(g['2027_g02']).toMatchObject({ year: 2027, name: '은혜길' });
  await page.click('[data-pe="2027_g02"]');
  await page.fill('#pgN', '기쁨길');
  await page.click('#pgS');
  await expect(page.locator('#toast')).toHaveText('저장했어요');
  g = await demoGroups(page);
  expect(g['2027_g02'].name).toBe('기쁨길');
  expect(g['2026_g02'].name).toBe('은혜길');                                                 // 올해 목장은 그대로
  await page.click('#pNew');
  await expect(page.locator('#toast')).toHaveText('목장을 만들었어요. 목장 이름(목자 이름)을 정해 주세요');
  g = await demoGroups(page);
  expect(Object.values(g).filter(x => x.year === 2027).length).toBe(3);
});

test('목장 배치: 목자·보기 계정에는 새가족 탭(목장 배치)이 없어요', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-27T10:00:00+09:00') });
  await seed(page, { members: PM, groups: PG });
  await login(page, EDIT_PW);
  await page.goto('/#welcome');
  await expect(page.locator('#wTabP')).toHaveCount(0);
});

test('목장 배치: 목자 칸이 비어 있어도 목장 이름이 교인 이름이면 그 사람이 목자(미배정에 안 나와요)', async ({ page }) => {
  const ms = { a: { name: '가하늘' }, s: { name: '소망길' }, b: { name: '나미배정' } };
  const gs = { '2026_g01': { id: '2026_g01', year: 2026, name: '소망길', leader: '', order: 1, members: [{ name: '가하늘', mid: 'a' }] } };
  await openPlace(page, { members: ms, groups: gs });
  await expect(page.locator('#pBody .panel').first().locator('.pchip')).toHaveText(['나미배정']);
  await expect(page.locator('#pBody .pgrp h3')).toContainText('소망길');
});

/* ---------- 새가족 출석: 아직 출석 안 한 사람 목록(바로 출석), 스크롤 상자 ---------- */
test('새가족 출석: 검색하지 않아도 "아직 출석 안 한 사람"이 가나다순으로 나오고 바로 출석, 출석하면 "오늘 출석 체크한 사람"으로. 두 목록은 화면 4/5 높이 상자 안에서 스크롤', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-27T10:00:00+09:00') });
  await seed(page, { members: { a: { name: '다나중' }, b: { name: '가먼저' }, c: { name: '나쉼표', status: 'break' }, d: { name: '라졸업', status: 'left' } } });
  await login(page, NF_PW);
  await page.goto('/#welcome');
  await expect(page.locator('#wTodo .wname b')).toHaveText(['가먼저', '나쉼표', '다나중']);   // 졸업은 빼요
  await expect(page.locator('#wTodoN')).toHaveText('3명');
  await page.click('#wTodo [data-chk="b"]');
  await expect(page.locator('#toast')).toHaveText('가먼저 출석');
  await expect(page.locator('#wTodo .wname b')).toHaveText(['나쉼표', '다나중']);
  await expect(page.locator('#wChk .wname b')).toHaveText(['가먼저']);
  for (const id of ['#wTodo', '#wChk']) {
    const st = await page.locator(id).evaluate(el => { const c = getComputedStyle(el); return [c.overflowY, Math.round(parseFloat(c.maxHeight) / window.innerHeight * 100)]; });
    expect(st).toEqual(['auto', 80]);
  }
  await page.fill('#ws', '다나');
  await expect(page.locator('#wTodoBox')).toBeHidden();                                   // 검색 중에는 검색 결과만
  await expect(page.locator('#wRes .wname b')).toHaveText(['다나중']);
  await page.fill('#ws', '');
  await expect(page.locator('#wTodoBox')).toBeVisible();
});

test('목장 배치: "여러 명 선택"을 누르고 여러 명을 골라 한 번에 옮기고("모두 고르기"도), 이름 검색으로 찾아요', async ({ page }) => {
  await openPlace(page);
  await expect(page.locator('#pAll')).toHaveCount(0);                                     // 처음엔 한 명씩
  await page.click('[data-pp="b"]');
  await page.click('[data-pp="c"]');
  await expect(page.locator('#pMove')).toContainText('다쉼표 님을');                       // 한 명 모드에서는 마지막 사람만
  await page.click('#pX');
  await page.click('#pMultiBtn');
  await page.click('#pAll');
  await expect(page.locator('#pMove')).toContainText('2명');
  await page.selectOption('#pTo', '2026_g01');
  await page.click('#pGo');
  await expect(page.locator('#toast')).toHaveText('2명 → 소망길');
  let g = await demoGroups(page);
  expect(g['2026_g01'].members.map(m => m.name)).toEqual(['가하늘', '나미배정', '다쉼표']);
  await page.fill('#pq', '바은');
  await expect(page.locator('#pBody .pchip')).toHaveText(['바은혜']);
  await expect(page.locator('#pBody .pgrp')).toHaveCount(1);                              // 검색된 사람이 있는 목장만
  await page.click('[data-pp="e"]');
  await page.fill('#pq', '가하');
  await page.click('[data-pp="a"]');
  await expect(page.locator('#pMove')).toContainText('2명');                              // 검색을 바꿔도 고른 사람은 그대로
  await page.selectOption('#pTo', '2026_g02');
  await page.click('#pGo');
  g = await demoGroups(page);
  expect(g['2026_g02'].members.map(m => m.name)).toEqual(['바은혜', '가하늘']);           // 이미 그 목장인 사람은 그대로
});

test('목장 배치: 엑셀 표를 붙여 넣으면 그대로 편성(병합된 목장 칸·생년 붙은 이름·새 목장·명단에 없는 이름), "목자 명단"부터는 무시', async ({ page }) => {
  const ms = { ...PM, n1: { name: '나동명', birthYear: 2001 }, n5: { name: '나동명', birthYear: 2005 } };
  await openPlace(page, { members: ms });
  await page.click('#pXlBtn');
  const tsv = ['목장\tNO.\t이름\t성별', '"소망길\n[소그룹실1]"\t1\t나미배정\t여', '\t2\t나동명05\t남', '\t3\t사없음\t', '기쁨길\t1\t바은혜\t여', '\t2\t다쉼표\t남', '', '2026 목자 명단\t\t\t', '\t\t가하늘\t'].join('\n');
  await page.fill('#pXlT', tsv);
  await page.click('#pXlRead');
  await expect(page.locator('#pXlPlan')).toContainText('소망길');
  await expect(page.locator('#pXlPlan')).toContainText('사없음');
  await expect(page.locator('#pXlPlan')).toContainText('새 목장');
  await page.click('#pXlGo');
  await page.click('#cfmY');
  await expect(page.locator('#toast')).toHaveText('2개 목장을 편성했어요');
  const g = await demoGroups(page);
  expect(g['2026_g01'].members).toEqual([{ name: '나미배정', mid: 'b' }, { name: '나동명05', mid: 'n5' }, { name: '사없음' }]);
  const joy = Object.values(g).find(x => x.name === '기쁨길');
  expect(joy).toMatchObject({ year: 2026, members: [{ name: '바은혜', mid: 'e' }, { name: '다쉼표', mid: 'c' }] });
  expect(g['2026_g02'].members).toEqual([]);                                               // 바은혜는 기쁨길로 옮겨졌어요
});

test('목장 배치: "수정" 옆 삭제 버튼은 "정말 삭제할까요?"에 "네"를 눌러야 지워요', async ({ page }) => {
  await openPlace(page);
  await expect(page.locator('[data-pe="2026_g02"]')).toHaveText('수정');
  await page.click('[data-pd="2026_g02"]');
  await expect(page.locator('#cfmQ')).toHaveText('정말 삭제할까요?');
  await page.click('#cfmN');
  expect(Object.keys(await demoGroups(page))).toContain('2026_g02');
  await page.click('[data-pd="2026_g02"]');
  await page.click('#cfmY');
  await expect(page.locator('#toast')).toHaveText('은혜길 목장을 삭제했어요');
  expect(Object.keys(await demoGroups(page))).not.toContain('2026_g02');
  await expect(page.locator('#pBody .panel').first().locator('.pchip')).toContainText(['바은혜']);   // 목원은 미배정으로
});

test('목장 배치: "여러 명 선택"에서 고른 사람들의 상태를 한꺼번에 장기결석자·재적으로 ("네"일 때만)', async ({ page }) => {
  await openPlace(page);
  await page.click('#pMultiBtn');
  await page.click('[data-pp="a"]');
  await page.click('[data-pp="b"]');
  await expect(page.locator('#pMove')).toContainText('2명');
  await page.click('[data-pst="break"]');
  await expect(page.locator('.cfm')).toContainText('2명을 ‘장기결석자’(으)로 바꿀까요?');
  await page.click('#cfmN');
  let d = await page.evaluate(() => JSON.parse(localStorage.getItem('demo')).members);
  expect([d.a.status, d.b.status]).toEqual([undefined, undefined]);
  await page.click('[data-pst="break"]');
  await page.click('#cfmY');
  await expect(page.locator('#toast')).toHaveText('2명을 ‘장기결석자’(으)로 바꿨어요');
  d = await page.evaluate(() => JSON.parse(localStorage.getItem('demo')).members);
  expect([d.a.status, d.b.status, d.c.status, d.a.name]).toEqual(['break', 'break', 'break', '가하늘']);
  await page.click('[data-pp="a"]');
  await page.click('[data-pst="active"]');
  await page.click('#cfmY');
  d = await page.evaluate(() => JSON.parse(localStorage.getItem('demo')).members);
  expect(d.a.status).toBe('active');
});

test('졸업: 상태 이름은 "졸업"(교적 필터·카드), 목장 배치 "수정"에는 목자 칸 없이 목장 이름만', async ({ page }) => {
  await openPlace(page);
  await page.click('#wTabM');
  await expect(page.locator('#mFilt [data-mf="left"]')).toHaveText('졸업 1');
  await page.click('#wTabP');
  await page.click('[data-pe="2026_g01"]');
  await expect(page.locator('#pgN')).toBeVisible();
  await expect(page.locator('#pgL')).toHaveCount(0);
  await expect(page.locator('#pBody .pgrp h3').first()).not.toContainText('목자');
});

test('교적 카드: 큰 사진이 조각(사진__p1, 사진__p2)으로 나뉘어 있어도 합쳐서 바로 보여요', async ({ page }) => {
  const px = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const half = Math.ceil(px.length / 2);
  await page.clock.install({ time: new Date('2026-12-27T10:00:00+09:00') });
  await seed(page, { members: { a: { name: '가하늘' } }, photos: { a: { data: '', url: '', parts: 2, main: true }, a__p1: { data: px.slice(0, half) }, a__p2: { data: px.slice(half) } } });
  await login(page, NF_PW);
  await page.goto('/#welcome');
  await page.click('#wTabM');
  await page.click('#mList [data-mcard="a"]');
  await expect(page.locator('#mCard img')).toHaveAttribute('src', px);
});
