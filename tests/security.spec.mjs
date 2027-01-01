// 보안 테스트: 누군가 이름·메모·연락처 같은 칸에 "화면을 조작하는 코드"를 적어 넣어도
// 앱은 그것을 글자로만 보여 주고 실행하지 않는지 확인해요. (모두 체험 모드 · 가짜 데이터)
import { test, expect } from '@playwright/test';

const X = (tag) => `<img src=x onerror="window.__xss=(window.__xss||[]).concat('${tag}')">`;

async function seedEvil(page) {
  await page.goto('/');
  const d = await page.inputValue('#date');
  const y = Number(d.slice(0, 4));
  const id = 'm_20000101_가짜';
  const members = {
    [id]: { name: '가짜' + X('name'), birthYear: 2000, hint: X('hint'), status: 'active', isNew: true, registeredAt: d, firstVisit: d },
    m_20010101_나짜: { name: '나짜', birthYear: 2001, status: 'break' },
  };
  const gid = `${y}_g01`;
  const groups = { [gid]: { id: gid, year: y, name: '목장' + X('group'), leader: X('leader'), order: 1,
    members: [{ name: '가짜' + X('name'), mid: id }, { name: '연결없음' + X('roster') }] } };
  const att = { [`${d}_${gid}`]: { date: d, gid, groupName: X('gname'), present: ['가짜' + X('name')], worship: [X('worship')], absent: [X('absent')],
    newPresent: [X('newp')], guests: [X('guest')], note: X('note'), ids: { ['가짜' + X('name')]: id } } };
  const contacts = { [id]: { phone: X('phone'), address: X('addr'), birth: '2000-01-01', memo: X('cmemo') } };
  const notes = { [id]: { enlist: X('enlist'), discharge: X('dis'), married: X('mar'), memo: X('nmemo') } };
  const welcome = { [d]: { date: d, checked: { [id]: { name: X('wname'), at: d } } } };
  const photos = { [id]: { data: '', url: 'javascript:window.__xss=1' } };
  await page.evaluate((x) => localStorage.setItem('demo', JSON.stringify(x)), { members, groups, att, contacts, notes, welcome, photos });
  await page.reload();
  return id;
}
async function login(page, pw) { await page.fill('#pw', pw); await page.click('#pwGo'); }

for (const [who, pw] of [['목자', '1234'], ['보기', '0000'], ['새가족팀', '5678']]) {
  test(`보안: 데이터에 숨긴 코드가 실행되지 않는다 (${who} 화면 전체)`, async ({ page }) => {
    const csp = [];
    page.on('console', (m) => { if (/Content Security Policy/i.test(m.text())) csp.push(m.text()); });
    await seedEvil(page);
    await login(page, pw);
    await page.waitForTimeout(300);
    let seen = '';
    for (const h of ['#dashboard', '#check', '#welcome']) { await page.goto('/' + h); await page.waitForTimeout(300); seen += await page.locator('body').innerText(); }
    if (pw === '1234') {
      await page.goto('/#check');
      const e = page.locator('#edit'); if (await e.count()) { await e.click(); await page.waitForTimeout(200); }
    }
    if (pw === '5678') {
      await page.goto('/#welcome');
      for (const t of ['#wTabC', '#wTabM', '#wTabB', '#wTabP', '#wTabR']) { await page.click(t); await page.waitForTimeout(250); }
      await page.click('#wTabM');
      const row = page.locator('#wPaneM [data-card], #wPaneM .wr button').first();
      if (await row.count()) { await row.click(); await page.waitForTimeout(400); }
      await page.click('#wTabC'); await page.fill('#ws', '가짜'); await page.waitForTimeout(300);
    }
    expect(await page.evaluate(() => window.__xss || null)).toBeNull();
    expect(await page.locator('img[src="x"]').count()).toBe(0);   // 끼워 넣은 그림 태그가 진짜 태그로 만들어지지 않음
    // 숨긴 코드는 글자 그대로 보여요
    expect(seen + await page.locator('body').innerText()).toContain('onerror');
  });
}

test('보안: 페이지 안에 직접 적힌 스크립트는 실행되지 않는다(CSP에 unsafe-inline 없음)', async ({ page }) => {
  await page.goto('/');
  const csp = await page.locator('meta[http-equiv="Content-Security-Policy"]').getAttribute('content');
  const script = csp.split(';').map(s => s.trim()).find(s => s.startsWith('script-src'));
  expect(script).not.toContain('unsafe-inline');
  expect(script).not.toContain('unsafe-eval');
  const ran = await page.evaluate(() => { const s = document.createElement('script'); s.textContent = 'window.__inl=1'; document.body.appendChild(s); return window.__inl || null; });
  expect(ran).toBeNull();
  await expect(page.locator('#pw')).toBeVisible();              // 앱 본체(app.js)는 잘 돌아요
});
