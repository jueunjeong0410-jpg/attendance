// 테스트용 가짜 구글 시트 / Apps Script 환경
// 실제 구글 시트처럼 동작하는 규칙을 일부 흉내 내요:
//  - 고정된 줄(열)과 고정 안 된 줄(열)을 한 칸으로 병합하면 오류
//  - 병합 칸의 일부만 고정하려고 하면 오류
//  - 이미 병합된 칸과 겹쳐서 병합하면 오류
// 실제 구글 서비스나 Firebase에는 전혀 접속하지 않아요. 이름은 모두 가짜예요.

const chain = (obj) => new Proxy(obj, {
  get(t, p) { return p in t ? t[p] : () => chain(t); },   // 모르는 꾸미기 함수(setBackground 등)는 그냥 통과
});

function makeSheet(name) {
  const sh = {
    name, frozenRows: 0, frozenCols: 0, merges: [], cells: {}, maxRows: 1000, maxCols: 26, cf: [],
    getName: () => sh.name,
    setName: (n) => { sh.name = n; return sh; },
    getMaxRows: () => sh.maxRows,
    getMaxColumns: () => sh.maxCols,
    insertColumnsAfter: (_a, n) => { sh.maxCols += n; },
    clear: () => { sh.cells = {}; return sh; },          // 실제처럼 병합은 남겨 둠
    clearConditionalFormatRules: () => { sh.cf = []; },
    setConditionalFormatRules: (r) => { sh.cf = r; },
    setColumnWidth() {}, setColumnWidths() {},
    setFrozenRows(n) {
      if (sh.merges.some(m => m.r <= n && m.r + m.nr - 1 > n)) throw new Error('병합 칸의 일부만 고정할 수 없어요');
      sh.frozenRows = n;
    },
    setFrozenColumns(n) {
      if (sh.merges.some(m => m.c <= n && m.c + m.nc - 1 > n)) throw new Error('병합 칸의 일부만 고정할 수 없어요(열)');
      sh.frozenCols = n;
    },
    getRange(r, c, nr = 1, nc = 1) { return makeRange(sh, r, c, nr, nc); },
    charts: [],
    getCharts: () => sh.charts.slice(),
    removeChart: (x) => { sh.charts = sh.charts.filter(y => y !== x); },
    insertChart: (x) => { sh.charts.push(x); },
    newChart() { const spec = { opts: {}, ranges: [] }; const b = { setChartType: (t) => { spec.type = t; return b; }, addRange: (r) => { spec.ranges.push(r.where); return b; },
      setNumHeaders: () => b, setPosition: (r, c) => { spec.pos = [r, c]; return b; }, setOption: (k, v) => { spec.opts[k] = v; return b; }, build: () => spec }; return b; },
    value(r, c) { return sh.cells[r + ',' + c]; },
    // 칸 내용으로 계산: 마지막 줄·열, 표 전체, 줄 지우기(아래 줄이 한 칸씩 올라와요)
    getLastRow() { return Object.keys(sh.cells).reduce((a, k) => Math.max(a, Number(k.split(',')[0])), 0); },
    getLastColumn() { return Object.keys(sh.cells).reduce((a, k) => Math.max(a, Number(k.split(',')[1])), 0); },
    getDataRange() { const nr = sh.getLastRow(), nc = sh.getLastColumn(); return makeRange(sh, 1, 1, Math.max(nr, 1), Math.max(nc, 1)); },
    deleteRow(r) {
      const next = {};
      Object.entries(sh.cells).forEach(([k, v]) => { const [y, x] = k.split(',').map(Number); if (y < r) next[k] = v; else if (y > r) next[(y - 1) + ',' + x] = v; });
      sh.cells = next; sh.deleted = (sh.deleted || 0) + 1;
    },
  };
  return sh;
}

function makeRange(sh, r, c, nr, nc) {
  const inside = (m) => m.r >= r && m.c >= c && m.r + m.nr <= r + nr && m.c + m.nc <= c + nc;
  const overlaps = (m) => !(m.r + m.nr <= r || r + nr <= m.r || m.c + m.nc <= c || c + nc <= m.c);
  const rg = {
    where: { r, c, nr, nc },
    setValues(v) { v.forEach((row, i) => row.forEach((x, j) => { sh.cells[(r + i) + ',' + (c + j)] = x; })); return chain(rg); },
    setValue(x) { sh.cells[r + ',' + c] = x; return chain(rg); },
    getValues() { return [...Array(nr).keys()].map(i => [...Array(nc).keys()].map(j => { const v = sh.cells[(r + i) + ',' + (c + j)]; return v === undefined ? '' : v; })); },
    breakApart() { sh.merges = sh.merges.filter(m => !overlaps(m)); return chain(rg); },
    merge() {
      const fr = sh.frozenRows, fc = sh.frozenCols;
      if (fr && r <= fr && r + nr - 1 > fr) throw new Error('고정된 줄과 고정 안 된 줄은 병합할 수 없어요');
      if (fc && c <= fc && c + nc - 1 > fc) throw new Error('고정된 열과 고정 안 된 열은 병합할 수 없어요');
      if (sh.merges.some(overlaps)) throw new Error('이미 병합된 칸과 겹쳐요');
      sh.merges.push({ r, c, nr, nc });
      return chain(rg);
    },
  };
  void inside;
  return chain(rg);
}

export function makeSpreadsheet(existingSheetNames = [], sheetValues = {}) {
  // 처음 내용이 있는 탭: 칸에 미리 채워 두고, 표 전체 읽기는 지금 칸 내용 그대로
  const withData = (n) => { const sh = makeSheet(n);
    (sheetValues[n] || []).forEach((row, i) => row.forEach((x, j) => { if (x !== '' && x != null) sh.cells[(i + 1) + ',' + (j + 1)] = x; }));
    const w = Math.max(0, ...(sheetValues[n] || []).map(r => r.length));
    const base = sh.getDataRange;
    sh.getDataRange = () => { const nr = sh.getLastRow(), nc = Math.max(sh.getLastColumn(), w); if (!nr) return { getValues: () => [] }; return makeRange(sh, 1, 1, nr, nc); };
    void base; return sh; };
  const ss = {
    sheets: existingSheetNames.map(withData),
    active: null,
    getSheetByName: (n) => ss.sheets.find(s => s.name === n) || null,
    getSheets: () => ss.sheets.slice(),
    insertSheet: (n) => { const s = makeSheet(n); ss.sheets.push(s); return s; },
    setActiveSheet: (s) => { ss.active = s; return s; },
    moveActiveSheet: (pos) => { ss.sheets = ss.sheets.filter(s => s !== ss.active); ss.sheets.splice(pos - 1, 0, ss.active); },
    toast() {},
  };
  return ss;
}

// Firestore REST 응답 형식으로 바꾸기
function toFs(v) {
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toFs) } };
  if (v === null || v === undefined) return { nullValue: null };
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (typeof v === 'object') return { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, toFs(x)])) } };
  return { stringValue: String(v) };
}

// Apps Script 전역 객체들(SpreadsheetApp, UrlFetchApp 등)을 가짜로 만들어요
export function makeAppsScriptGlobals({ ss, groups = [], records = [], collections = {}, now = '2026-11-23', oauth = true, password = true, props = {}, mailFail = false }) {
  const id = (o) => o.id || (o.date + '_' + o.gid);
  const doc = (col) => (o) => ({ name: `projects/x/databases/(default)/documents/${col}/${id(o)}`, fields: Object.fromEntries(Object.entries(o).filter(([k]) => k !== 'id' || col === 'groups').map(([k, x]) => [k, toFs(x)])) });
  const data = { groups, attendance: records, members: [], contacts: [], welcome: [], ...collections };
  const calls = [];   // 테스트에서 어떤 요청을 보냈는지 확인용
  const g = {
    calls, commits: [], mails: [], pushes: [], props, triggers: [], ntfy429: 0,
    SpreadsheetApp: {
      getActive: () => Object.assign(ss, { getUrl: () => 'https://docs.google.com/spreadsheets/d/fake' }),
      newConditionalFormatRule: () => chain({ build: () => ({}) }),
    },
    PropertiesService: { getScriptProperties: () => ({
      getProperties: () => ({ ...(password
        ? { FIREBASE_API_KEY: 'fake', FIREBASE_PROJECT_ID: 'fake', VIEWER_EMAIL: 'viewer@fake', VIEWER_PASSWORD: 'fake-pw' }
        : { FIREBASE_PROJECT_ID: 'fake' }), ...props }),
      getProperty: (k) => (k in props ? props[k] : null),
      setProperty: (k, v) => { props[k] = v; },
      deleteProperty: (k) => { delete props[k]; },
    }) },
    Charts: { ChartType: { LINE: 'LINE', BAR: 'BAR' } },
    MailApp: { sendEmail: (m) => { if (mailFail) throw new Error('메일 실패'); g.mails.push(m); } },
    ScriptApp: { getOAuthToken: () => (oauth ? 'fake-oauth' : null), WeekDay: { SUNDAY: 'SUNDAY' }, getProjectTriggers: () => g.triggers, deleteTrigger: (t) => { g.triggers = g.triggers.filter(x => x !== t); },
      newTrigger: (fn) => { const t = { fn, spec: [] , getHandlerFunction: () => fn }; const b = new Proxy({}, { get: (_o, k) => (k === 'create' ? () => { g.triggers.push(t); return t; } : (...a) => { t.spec.push([k, ...a]); return b; }) }); return b; } },
    UrlFetchApp: {
      fetch(url, opt = {}) {
        calls.push({ url, auth: opt.headers && opt.headers.Authorization, method: opt.method || 'get' });
        const ok = (body) => ({ getResponseCode: () => 200, getContentText: () => JSON.stringify(body) });
        if (url.includes('signInWithPassword')) return password ? ok({ idToken: 'fake-token' }) : { getResponseCode: () => 400, getContentText: () => '{}' };
        if (opt.headers && opt.headers.Authorization === 'Bearer fake-oauth' && !oauth) return { getResponseCode: () => 403, getContentText: () => '{}' };
        if (url === 'https://ntfy.sh') {
          g.ntfyCalls = (g.ntfyCalls || 0) + 1;
          if (g.ntfy429 > 0) { g.ntfy429--; return { getResponseCode: () => 429, getContentText: () => '{}' }; }
          g.pushes.push({ ...JSON.parse(opt.payload), auth: opt.headers && opt.headers.Authorization }); return ok({ id: 'x' }); }
        if (url.includes('googleusercontent.com/') || url.includes('docs.google.com/sheets-images/')) {   // 메인 사진 칸의 그림 (가짜 그림)
          g.imageFetches = (g.imageFetches || []).concat([url]);
          if (url.includes('broken')) return { getResponseCode: () => 404, getContentText: () => '' };
          if (/=[sw]\d+$/.test(url)) return { getResponseCode: () => 403, getBlob: () => ({ getContentType: () => 'text/html', getBytes: () => [] }) };   // 실제처럼 크기 줄이기는 막혀 있어요
          if (url.includes('giant')) return { getResponseCode: () => 200, getBlob: () => ({ getContentType: () => 'image/jpeg', getBytes: () => new Array(5000000).fill(66) }) };
          if (url.includes('huge')) return { getResponseCode: () => 200, getBlob: () => ({ getContentType: () => 'image/jpeg', getBytes: () => new Array(700000).fill(65) }) };
          return { getResponseCode: () => 200, getBlob: () => ({ getContentType: () => 'image/jpeg', getBytes: () => [1, 2, 3] }) };
        }
        if (url.includes(':commit')) { const b = JSON.parse(opt.payload); g.commits.push(b); return ok({ writeResults: b.writes.map(() => ({})) }); }
        const col = (url.match(/documents\/([a-z]+)/) || [])[1];
        return ok({ documents: (data[col] || []).map(doc(col)) });
      },
    },
    Utilities: { sleep() {}, base64Encode: (b) => Buffer.from(b).toString('base64'), getUuid: () => { g.uuidN = (g.uuidN || 0) + 1; return 'fake-' + String(g.uuidN).padStart(4, '0') + '-uuid-abcdef12'; }, formatDate: (d, _tz, fmt) => (fmt === 'yyyy' ? now.slice(0, 4) : fmt === 'yyyy-MM-dd' ? now : fmt === 'yyyy-MM' ? now.slice(0, 7)
      : fmt === 'u' ? String(new Date(now + 'T12:00:00Z').getUTCDay() || 7) : '11/23 02:00') },
    console: { error() {}, log() {} },
  };
  return g;
}
