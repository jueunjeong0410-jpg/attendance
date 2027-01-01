/**
 * 청년부 출석 → 구글 시트 자동 기록 (Google Apps Script)
 *
 * 하는 일: 앱(Firebase)에 저장된 출석 기록을 읽어서 연도별 시트('2026 출석현황' 등)에 월별 표로 적어요.
 *   - 왼쪽: A열 목장, B열 이름 (고정)
 *   - 오른쪽: 월별 표가 이어지고, 달과 달 사이는 한 열 비워요
 *   - O = 목장모임까지 참석, △ = 예배만, X = 결석, 빈칸 = 그 주 기록 없음
 *   - 맨 위 3번째 줄: 날짜별 총 참석(O+△), 4번째 줄: 날짜별 방문자 수 합계
 *
 * 설정 (코드에는 비밀번호를 적지 않아요):
 *   Apps Script 왼쪽 톱니바퀴(프로젝트 설정) → 스크립트 속성
 *     FIREBASE_PROJECT_ID  Firebase 웹 설정의 projectId (필수)
 *   Firebase 읽기는 이 스크립트 주인의 구글 로그인으로 해요(비밀번호 필요 없음).
 *   그래서 이 스크립트 주인 = Firebase 프로젝트 주인이어야 하고, appsscript.json에 datastore 권한이 있어야 해요.
 *   (예전 방식) 구글 로그인이 안 되면 스크립트 속성의 FIREBASE_API_KEY·VIEWER_EMAIL·VIEWER_PASSWORD로 로그인해요.
 *
 * 분기별 통계: '분기별통계' 탭을 맨 앞에 두고 분기마다 한 줄씩 채워요. 계산은 'report' 파일(앱의 report.js와 같은 내용)에 있어요.
 * 새가족: 앱에서 '새가족 등록'을 하면 '새가족' 탭(두 번째)에 인적사항이 올라가요.
 * 알림 (메일·휴대폰 푸시, 둘 다 무료):
 *   1) 새가족 등록 → 회계팀에 헌금봉투 준비 부탁   스크립트 속성 NEWCOMER_EMAILS / NEWCOMER_PUSH
 *   2) 주일 15:30 무렵 출석 미제출 목장 → 그 목장 목자에게만   '알림 채널' 탭(1~15번 채널, B열에 목장 이름)
 *   3) 주일 15:30 무렵, 17:30 무렵 한 번 더: 목자 체크 ↔ 새가족팀 체크가 다른 목장 → 그 목장 목자 채널 + 새가족팀 채널
 *      전체 요약(어느 목장이 안 냈는지)은 관리자에게   스크립트 속성 REMIND_EMAILS / REMIND_PUSH
 *   _EMAILS 는 메일 주소(쉼표로 여러 명), _PUSH 는 ntfy 앱의 비밀 채널 이름이에요. 비워 두면 그 방법은 안 보내요.
 * 교인 명단의 기준은 '메인' 탭이에요(업데이트할 때마다 앱과 맞춰요).
 * 출결버스 예전 출석은 '출결버스 기록' 탭에 있고, 연도별 출석현황 표에 '출'로 보여요.
 *
 * 주의: 연도별 출석현황 시트와 분기별통계 탭은 업데이트할 때마다 새로 그려져요. 직접 적은 내용은 지워져요.
 */

var SHEET_NAME = '출석현황';   // 연도별 시트 이름: '2026 출석현황' 처럼 앞에 연도가 붙어요
var FIRST_DATA_COL = 2;   // 0부터 셈: 0=A(목장), 1=B(이름), 2=C부터 날짜
var HEADER_ROWS = 4;      // 1줄: 월, 2줄: 날짜, 3줄: 총 참석, 4줄: 방문자 수

/* ---------- 메뉴 ---------- */
function onOpen() {
  SpreadsheetApp.getUi().createMenu('출석')
    .addItem('지금 업데이트', 'updateAttendanceSheet')
    .addItem('1시간마다 자동 업데이트 켜기', 'turnOnHourlyUpdate')
    .addItem('알림 예약 켜기 (주일 15:30·17:30, 월말 생일자)', 'turnOnSundayReminder')
    .addSeparator()
    .addItem('알림 시험 보내기', 'testAlerts')
    .addSeparator()
    .addItem('알림 채널 만들기·확인 (목장 1~15번 + 새가족팀)', 'setupMokjaAlerts')
    .addItem('알림 채널 시험 보내기 (하나만)', 'testMokjaAlert')
    .addItem('다음 달 생일자 미리 보내기 (새가족팀 채널로만)', 'previewBirthdays')
    .addItem('중복 교인 합치기 (이름 뒤 생년 두 자리)', 'mergeSuffixDuplicates')
    .addItem('메인에서 지운 교인을 앱에서도 지우기', 'cleanupNotInMain')
    .addItem('메인 사진 다시 불러오기 (앱 사진)', 'refreshMainPhotos')
    .addToUi();
}

function turnOnHourlyUpdate() {
  ScriptApp.getProjectTriggers()
    .filter(function (t) { return t.getHandlerFunction() === 'updateAttendanceSheet'; })
    .forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('updateAttendanceSheet').timeBased().everyHours(1).create();
  SpreadsheetApp.getActive().toast('1시간마다 자동으로 업데이트돼요.', '출석');
}

/* ---------- 실행 ---------- */
function updateAttendanceSheet() {
  var p = props_();
  var token = auth_(p);
  var groups = listDocs_(p, token, 'groups');
  var records = listDocs_(p, token, 'attendance');
  var welcomes = listDocs_(p, token, 'welcome');
  var members = listDocs_(p, token, 'members');
  var thisYear = Number(Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy'));
  var ss = SpreadsheetApp.getActive(), ctx = {};   // ctx: 메인 동기화에서 읽은 연락처를 다시 읽지 않게(읽기 한도 아끼기)
  // '메인'(전체 청년부 교적부)이 기준: 메인의 새 사람 → 앱, 연락처·주소 양쪽 맞추기, 앱 새가족 등록 → 메인, 사진
  if (token.admin && ss.getSheetByName(MAIN_SHEET)) {
    try { if (syncMain_(p, token, members, ctx)) members = listDocs_(p, token, 'members'); } catch (e) { console.error('메인 동기화 실패: ' + e); }
  }
  // 예전 '출석현황' 시트가 있으면 지우지 않고 올해 시트 이름으로 바꿔 써요
  var old = ss.getSheetByName(SHEET_NAME);
  if (old && !ss.getSheetByName(sheetNameForYear(thisYear))) old.setName(sheetNameForYear(thisYear));
  // 분기별 통계는 언제나 맨 앞 탭, 그다음 새가족 탭
  var qs = writeQuarterSheet_(buildQuarterGrid(groups, records, welcomes, members));
  // '메인'(전체 청년부 교적부) 탭이 있으면 언제나 맨 앞, 그다음 분기별통계 · 새가족 · 연도별 출석현황
  var base = ss.getSheetByName(MAIN_SHEET) ? 1 : 0;
  if (base) { ss.setActiveSheet(ss.getSheetByName(MAIN_SHEET)); ss.moveActiveSheet(1); }
  ss.setActiveSheet(qs); ss.moveActiveSheet(base + 1);
  var front = base + 1;
  if (token.admin) {   // 연락처(전화·주소)는 스크립트 주인의 구글 로그인으로만 읽을 수 있어요
    var contacts = ctx.contacts;
    if (!contacts) { contacts = {}; listDocs_(p, token, 'contacts').forEach(function (c) { contacts[c.id] = c; }); }
    var nf = writeNewcomerSheet_(buildNewcomerRows(members, contacts, records, welcomes));
    ss.setActiveSheet(nf); ss.moveActiveSheet(base + 2); front = base + 2;
    syncNotifyConfig_(p, token);   // 새가족 알림은 앱(새가족팀 휴대폰)이 보내요. 채널 이름만 Firebase에 넣어 둬요
    // 교적부(연락처 포함)·연도별 소속: 앱에서 고친 내용이 그대로 따라와요(시트는 보기용, 직접 고친 건 덮어써져요)
    try { if (linkGroupMembers_(p, token, groups, members, thisYear)) groups = listDocs_(p, token, 'groups'); } catch (e) { console.error('목장 명단 연결 실패: ' + e); }
    var notes = {};
    listDocs_(p, token, 'notes').forEach(function (n) { notes[n.id] = n; });
    try { writeMilSheet_(members, notes, groups, thisYear); } catch (e) { console.error('군청년&결혼 탭 실패: ' + e); }
    writeTable_(BOOK_SHEET, '청년부 교적부', ROSTER_HEAD(thisYear), buildRosterRows(members, contacts, groups, thisYear, notes));
    var hist = buildHistoryTable(members, groups);
    writeTable_(HISTORY_SHEET, '연도별 목장 소속', hist.head, hist.rows);
    // 앱 '목장 배치'에서 짠 목장: 올해와 다음 해(미리 짠 목장)를 'YYYY 목장 편성' 탭에
    placementYears(groups, thisYear).forEach(function (y) {
      writeTable_(y + ' ' + PLACE_SHEET, y + '년 목장 편성', ['목장', '목자', '이름', '상태'], buildPlacementRows(members, groups, y));
    });
  }
  if (alertSheet_()) writeMokjaSheet_(mokjaTopics_(false), groups, thisYear);   // 목장 이름 연결 상태만 새로 확인
  // 출결버스 예전 기록은 연도별 표에만 '출'로 더해요(현장 출석과 같은 자리)
  var cbHistory = [];
  try { cbHistory = readCheckbusHistory_(members); } catch (e) { console.error('출결버스 기록 읽기 실패: ' + e); }
  var gridWelcomes = mergeWelcomes(welcomes, cbHistory);
  var gp = PropertiesService.getScriptProperties();
  yearsToWrite(records.concat(cbHistory), thisYear).forEach(function (y, i) {
    var yearRecords = records.filter(function (r) { return String(r.date || '').slice(0, 4) === String(y); });
    // 목장은 해마다 새로 짜요. 그 해 목장만 쓰고, 다른 해 목장 이름은 기록에 남은 이름 그대로 둬요
    var yearGroups = groups.filter(function (g) { return groupYear(g) === y; });
    var yearWelcomes = gridWelcomes.filter(function (w) { return String(w.date || '').slice(0, 4) === String(y); });
    // 올해 표에만 '기타' 줄에 목장 없는 교인 명단 전체를 넣어요(지난 연도 표는 그해 기록 그대로)
    // 그해 목장이 하나도 없으면(앱 쓰기 전 해) 목장 칸에 '출결버스'라고 적어요
    var grid = buildGrid(yearGroups, yearRecords, y + '년 청년부 출석', yearWelcomes, members, y === thisYear, yearGroups.length ? '기타' : '출결버스');
    var name = sheetNameForYear(y), sh = ss.getSheetByName(name);
    // 지난 연도 표는 내용이 그대로면 다시 그리지 않아요(시간 절약)
    var key = 'GRID_HASH_' + y, hash = String(hashText_(JSON.stringify(grid)));
    if (y === thisYear || !sh || gp.getProperty(key) !== hash) { sh = writeSheet_(grid, name); gp.setProperty(key, hash); }
    ss.setActiveSheet(sh); ss.moveActiveSheet(Math.min(i + 1 + front, ss.getSheets().length));   // 분기별통계·새가족 다음, 최신 연도부터
  });
}

/* ---------- 분기별 통계 탭 ---------- */
var QUARTER_SHEET = '분기별통계';
var Q_HEAD = ['분기', '기간', '주일 수', '평균 예배 출석(공식)', '평균 목장모임', '최고', '최저', '방문자 합계', '주일 평균 방문자', '새가족 등록', '새가족 3회 이상 출석', '목장 명단 인원', '4주 연속 결석'];

// 시트에 쓸 값 만들기 (순수 계산: 테스트 대상)
function buildQuarterGrid(groups, records, welcomes, members) {
  var qs = quartersWithData(records, welcomes).reverse();   // 최신 분기부터
  var stats = qs.map(function (q) { return quarterStats(q, groups, records, welcomes, members); });
  var rows = [['청년부 분기별 통계', ''], [''], Q_HEAD];
  var sections = { summaryHead: 3, rateHeads: [], absentHead: 0 };
  stats.forEach(function (s) {
    rows.push([s.label, s.from.slice(5).replace('-', '/') + ' ~ ' + s.to.slice(5).replace('-', '/'), s.sundays, s.avgOfficial, s.avgGroup,
      s.maxOfficial, s.minOfficial, s.guests, s.avgGuests, s.newcomers, s.settled, s.roster, s.absent4.length]);
  });
  if (!stats.length) rows.push(['아직 출석 기록이 없어요']);
  // 연도별 목장 출석률(%) 표: 목장 × 1~4분기
  var years = {};
  stats.forEach(function (s) { years[s.q.slice(0, 4)] = true; });
  Object.keys(years).sort().reverse().forEach(function (y) {
    rows.push(['']);
    sections.rateHeads.push(rows.length + 1);
    rows.push([y + '년 목장별 출석률(%)', '1분기', '2분기', '3분기', '4분기']);
    var byQ = {};
    stats.forEach(function (s) { if (s.q.slice(0, 4) === y) byQ[s.q.slice(-1)] = s; });
    var names = [], seen = {};
    [1, 2, 3, 4].forEach(function (n) { (byQ[n] ? byQ[n].groupRates : []).forEach(function (g) { if (!seen[g.gid]) { seen[g.gid] = true; names.push(g); } }); });
    names.forEach(function (g) {
      rows.push([g.name].concat([1, 2, 3, 4].map(function (n) {
        var r = byQ[n] && byQ[n].groupRates.filter(function (x) { return x.gid === g.gid; })[0];
        return r && r.rate != null ? r.rate : '';
      })));
    });
  });
  // 최근 분기 4주 연속 결석 명단
  if (stats.length && stats[0].absent4.length) {
    rows.push(['']);
    sections.absentHead = rows.length + 1;
    rows.push([stats[0].label + ' 4주 연속 결석', '목장']);
    stats[0].absent4.forEach(function (a) { rows.push([a.name, a.group]); });
  }
  var width = Q_HEAD.length;
  rows = rows.map(function (r) { var x = r.slice(); while (x.length < width) x.push(''); return x; });
  // 그래프용 표 (최신 분기): 주별 출석 추이, 목장별 평균 출석률(60% 미만은 따로 → 빨간 막대)
  var chart = null;
  if (stats.length && stats[0].weekly.length) {
    var s0 = stats[0];
    chart = {
      label: s0.label,
      weekly: [['주일', '예배 출석(공식)', '목장모임']].concat(s0.weekly.map(function (w) {
        return [Number(w.date.slice(5, 7)) + '/' + Number(w.date.slice(8, 10)), w.official, w.group];
      })),
      rates: [['목장', '60% 이상', '60% 미만']].concat(s0.groupRates.filter(function (g) { return g.rate != null; })
        .sort(function (a, b) { return b.rate - a.rate; })
        .map(function (g) { return [g.name, g.rate >= 60 ? g.rate : '', g.rate < 60 ? g.rate : '']; }))
    };
  }
  return { values: rows, width: width, sections: sections, quarters: stats.length, chart: chart };
}

function writeQuarterSheet_(grid) {
  var ss = SpreadsheetApp.getActive();
  var sh = ss.getSheetByName(QUARTER_SHEET) || ss.insertSheet(QUARTER_SHEET);
  sh.clear(); sh.clearConditionalFormatRules();
  sh.getRange(1, 1, sh.getMaxRows(), sh.getMaxColumns()).breakApart();
  sh.setFrozenRows(0); sh.setFrozenColumns(0);
  var v = grid.values;
  if (sh.getMaxColumns() < grid.width) sh.insertColumnsAfter(sh.getMaxColumns(), grid.width - sh.getMaxColumns());
  sh.getRange(1, 1, v.length, grid.width).setValues(v);
  sh.getRange(1, 1).setFontWeight('bold').setFontSize(14);
  sh.getRange(1, 2).setValue('업데이트 ' + Utilities.formatDate(new Date(), 'Asia/Seoul', 'M/d HH:mm')).setFontColor('#5b6b62');
  sh.getRange(grid.sections.summaryHead, 1, 1, grid.width).setFontWeight('bold').setBackground('#1f5c3f').setFontColor('#ffffff').setWrap(true).setVerticalAlignment('middle');
  grid.sections.rateHeads.forEach(function (r) { sh.getRange(r, 1, 1, 5).setFontWeight('bold').setBackground('#cfe6d6').setFontColor('#1f5c3f'); });
  if (grid.sections.absentHead) sh.getRange(grid.sections.absentHead, 1, 1, 2).setFontWeight('bold').setBackground('#fbe3dc').setFontColor('#b3402a');
  sh.setFrozenRows(grid.sections.summaryHead);
  sh.setColumnWidth(1, 150); sh.setColumnWidth(2, 110);
  sh.setColumnWidths(3, grid.width - 2, 92);
  drawQuarterCharts_(sh, grid.chart);
  return sh;
}

// 그래프: 표 오른쪽(O열)에 '주별 출석 추이'(선)와 '목장별 평균 출석률'(막대). 그래프 재료는 X열부터 적어 둬요.
var CHART_DATA_COL = 24;   // X열
function drawQuarterCharts_(sh, c) {
  sh.getCharts().forEach(function (x) { sh.removeChart(x); });
  if (!c) return;
  var need = CHART_DATA_COL + 6;
  if (sh.getMaxColumns() < need) sh.insertColumnsAfter(sh.getMaxColumns(), need - sh.getMaxColumns());
  var wk = sh.getRange(1, CHART_DATA_COL, c.weekly.length, 3).setValues(c.weekly);
  sh.getRange(1, CHART_DATA_COL).setValue('주일');
  var rt = c.rates.length > 1 ? sh.getRange(1, CHART_DATA_COL + 4, c.rates.length, 3).setValues(c.rates) : null;
  sh.getRange(1, CHART_DATA_COL, 1, 7).setFontWeight('bold').setFontColor('#5b6b62');
  sh.insertChart(sh.newChart().setChartType(Charts.ChartType.LINE)
    .addRange(sh.getRange(1, CHART_DATA_COL, c.weekly.length, 3))
    .setNumHeaders(1).setPosition(3, 15, 0, 0)
    .setOption('title', c.label + ' 주별 출석 추이').setOption('width', 640).setOption('height', 320)
    .setOption('legend', { position: 'top' }).setOption('pointSize', 7).setOption('curveType', 'function')
    .setOption('vAxis', { minValue: 0 })
    .setOption('series', { 0: { color: '#2a78d6', lineWidth: 3 }, 1: { color: '#eb6834', lineWidth: 2, lineDashStyle: [6, 4] } })
    .build());
  if (rt) sh.insertChart(sh.newChart().setChartType(Charts.ChartType.BAR)
    .addRange(sh.getRange(1, CHART_DATA_COL + 4, c.rates.length, 3))
    .setNumHeaders(1).setPosition(21, 15, 0, 0)
    .setOption('title', c.label + ' 목장별 평균 출석률 (%)').setOption('width', 640).setOption('height', Math.max(260, 40 + 28 * (c.rates.length - 1)))
    .setOption('isStacked', true).setOption('legend', { position: 'top' })
    .setOption('hAxis', { minValue: 0, maxValue: 100 })
    .setOption('series', { 0: { color: '#2a78d6' }, 1: { color: '#e34948' } })
    .build());
}

/* ---------- 연도별 시트 ---------- */
var LEGACY_YEAR = 2026;   // 연도 표시가 없는 예전 목장은 2026년 목장
function groupYear(g) { return Number(g.year) || LEGACY_YEAR; }
function sheetNameForYear(y) { return y + ' ' + SHEET_NAME; }

/* ---------- 출결버스 기록 (앱 전에 쓰던 출결버스의 예전 출석) ----------
 * '출결버스 기록' 탭: 1줄은 머리글, A열 이름(동명이인은 '나동명05'처럼 생년 두 자리), E열 출석한 날짜들(쉼표로 구분, 2020-07-12 꼴)
 * 이 기록은 연도별 출석현황 표에만 '출'로 보여요. 앱(Firebase)에는 넣지 않아서 새가족 통계·알림은 그대로예요.
 * 개인정보라 이 탭은 비공개 시트에만 있어요(코드·GitHub에는 없어요).
 */
var CB_HISTORY_SHEET = '출결버스 기록';
// 순수 계산(테스트 대상): 표 → 현장 출석과 같은 꼴 [{ date, checked: { 교인id: { name } } }]
function checkbusHistoryWelcomes(rows, members) {
  var uniq = uniqueNames(members || []), byDate = {};
  (rows || []).slice(1).forEach(function (r) {
    var name = String(r[0] == null ? '' : r[0]).trim();
    if (!name) return;
    var id = uniq[name] || ('cb:' + name);   // 앱 교인 명단에서 못 찾으면 이름만으로 보여요
    String(r[4] == null ? '' : r[4]).split(/[,\s]+/).forEach(function (d) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return;
      (byDate[d] = byDate[d] || {})[id] = { name: name };
    });
  });
  return Object.keys(byDate).sort().map(function (d) { return { date: d, checked: byDate[d] }; });
}
// 같은 날 현장 출석 두 가지(앱 새가족팀 체크 + 출결버스)를 합쳐요. 원래 목록은 바꾸지 않아요
function mergeWelcomes(a, b) {
  var by = {};
  [].concat(a || [], b || []).forEach(function (w) {
    if (!w || !w.date) return;
    var cur = by[w.date] || (by[w.date] = { date: w.date, checked: {} });
    Object.keys(w.checked || {}).forEach(function (id) { if (!cur.checked[id]) cur.checked[id] = w.checked[id]; });
  });
  return Object.keys(by).sort().map(function (d) { return by[d]; });
}
function hashText_(s) {
  var h = 0;
  for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h;
}
function readCheckbusHistory_(members) {
  var sh = SpreadsheetApp.getActive().getSheetByName(CB_HISTORY_SHEET);
  return sh ? checkbusHistoryWelcomes(sh.getDataRange().getValues(), members) : [];
}

// 기록이 있는 연도 + 올해(기록이 없어도 빈 표를 만들어 둠), 최신 연도부터
function yearsToWrite(records, thisYear) {
  var ys = {}; ys[thisYear] = true;
  records.forEach(function (r) { var y = Number(String(r.date || '').slice(0, 4)); if (y) ys[y] = true; });
  return Object.keys(ys).map(Number).sort(function (a, b) { return b - a; });
}

/* ---------- 앱에서 저장하면 바로 업데이트 (웹 앱 신호) ----------
 * 앱이 출석·명단을 저장한 직후 이 스크립트의 웹 앱 주소로 "업데이트해 줘" 신호만 보내요.
 * 신호에는 데이터가 전혀 없고, 시트는 언제나 Firebase에서 직접 읽어 와요.
 * 그래서 누가 이 주소를 알아도 할 수 있는 일은 '시트 새로고침'뿐이에요.
 * 여러 목장이 동시에 제출해도 한 번에 하나씩 차례로 처리해요(잠금).
 * 보안: 이 주소는 공개돼 있어서 누가 신호를 마구 보내면 Firebase 무료 읽기 한도(하루 5만 번)를 다 써서
 *   앱이 멈출 수 있어요. 그래서 ① 신호로 하는 업데이트는 2분에 한 번까지 ② 하루 12번까지만 해요.
 *   2분 안에 또 온 신호는 버리지 않고 '밀린 업데이트'로 표시해 두었다가 2분 뒤에 한 번에 해요.
 *   하루 한도를 넘으면 1시간마다 하는 자동 업데이트가 나머지를 맡아요.
 *   주소만 열어 보는 것(GET)은 아무 일도 하지 않아요.
 */
var SIGNAL_GAP_MS = 120000;   // 신호 업데이트 사이 최소 간격(2분)
var SIGNAL_DAY_MAX = 12;      // 신호로 하는 업데이트는 하루 최대 12번
function doPost(e) { return handleSignal_(); }
function doGet(e) { return ContentService.createTextOutput('ok'); }

function kDay_(ms) { return new Date(ms + 9 * 3600000).toISOString().slice(0, 10); }   // 한국 날짜
function signalCount_(sp, now) {
  var v = String(sp.getProperty('SIGNAL_DAY') || '').split('|');
  return v[0] === kDay_(now) ? Number(v[1] || 0) : 0;
}
function handleSignal_() {
  var sp = PropertiesService.getScriptProperties(), now = Date.now();
  if (signalCount_(sp, now) >= SIGNAL_DAY_MAX) return ContentService.createTextOutput('limit');
  if (now - Number(sp.getProperty('SIGNAL_LAST') || 0) < SIGNAL_GAP_MS) {
    sp.setProperty('SIGNAL_PENDING', '1');
    scheduleCatchUp_(sp, now);
    return ContentService.createTextOutput('later');
  }
  return runSignalUpdate_(sp, now);
}
function runSignalUpdate_(sp, now) {
  // 잠금을 기다리기 전에 먼저 '방금 했음'을 적어서, 한꺼번에 몰린 신호는 바로 돌려보내요
  sp.setProperty('SIGNAL_LAST', String(now));
  sp.setProperty('SIGNAL_DAY', kDay_(now) + '|' + (signalCount_(sp, now) + 1));
  sp.deleteProperty('SIGNAL_PENDING');
  return runUpdateSafely_();
}
// 밀린 업데이트: 2분 뒤 한 번만 도는 예약을 걸어요(이미 걸려 있으면 또 걸지 않아요)
function scheduleCatchUp_(sp, now) {
  var at = Number(sp.getProperty('CATCHUP_AT') || 0);
  if (at && now - at < 10 * 60000) return;
  try {
    ScriptApp.newTrigger('signalCatchUp').timeBased().after(SIGNAL_GAP_MS + 10000).create();
    sp.setProperty('CATCHUP_AT', String(now));
  } catch (e) { console.error('밀린 업데이트 예약 실패: ' + e); }
}
function signalCatchUp() {
  var sp = PropertiesService.getScriptProperties(), now = Date.now();
  try {
    ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'signalCatchUp') ScriptApp.deleteTrigger(t); });
  } catch (e) { console.error(e); }
  sp.deleteProperty('CATCHUP_AT');
  if (sp.getProperty('SIGNAL_PENDING') && signalCount_(sp, now) < SIGNAL_DAY_MAX) runSignalUpdate_(sp, now);
}

function runUpdateSafely_() {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return ContentService.createTextOutput('busy');
  try {
    updateAttendanceSheet();
    return ContentService.createTextOutput('ok');
  } catch (err) {
    // 오류를 숨기지 않고 다시 던져서, Apps Script '실행' 기록에 '실패'로 보이게 해요
    console.error(err);
    throw err;
  } finally {
    lock.releaseLock();
  }
}

/* ---------- Firebase 읽기 ---------- */
function props_() {
  var p = PropertiesService.getScriptProperties().getProperties();
  if (!p.FIREBASE_PROJECT_ID) throw new Error('스크립트 속성에 FIREBASE_PROJECT_ID 값이 없어요.');
  return p;
}
function docsUrl_(p) {
  return 'https://firestore.googleapis.com/v1/projects/' + encodeURIComponent(p.FIREBASE_PROJECT_ID) + '/databases/(default)/documents';
}
// 1순위: 스크립트 주인의 구글 로그인(비밀번호 없음). 2순위(예전 방식): 보기 계정 비밀번호
function auth_(p) {
  var t = null;
  try { t = ScriptApp.getOAuthToken(); } catch (e) { t = null; }
  if (t) {
    var h = { Authorization: 'Bearer ' + t, 'X-Goog-User-Project': p.FIREBASE_PROJECT_ID };
    var res = UrlFetchApp.fetch(docsUrl_(p) + '/groups?pageSize=1', { headers: h, muteHttpExceptions: true });
    if (res.getResponseCode() === 200) return { headers: h, admin: true };
  }
  if (p.VIEWER_PASSWORD) return { headers: { Authorization: 'Bearer ' + signIn_(p) }, admin: false };
  throw new Error('Firebase에 접속하지 못했어요. 이 스크립트 주인이 Firebase 프로젝트 주인인지, appsscript.json에 datastore 권한이 있는지 확인해 주세요.');
}
function signIn_(p) {
  var res = UrlFetchApp.fetch(
    'https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=' + encodeURIComponent(p.FIREBASE_API_KEY), {
      method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      payload: JSON.stringify({ email: p.VIEWER_EMAIL, password: p.VIEWER_PASSWORD, returnSecureToken: true })
    });
  if (res.getResponseCode() !== 200) throw new Error('Firebase 로그인 실패: 보기 계정 이메일·비밀번호를 확인해 주세요.');
  return JSON.parse(res.getContentText()).idToken;
}

function listDocs_(p, auth, collection) {
  var out = [], pageToken = '';
  do {
    var url = docsUrl_(p) + '/' + collection + '?pageSize=300' +
      (pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : '');
    var res = UrlFetchApp.fetch(url, { headers: auth.headers, muteHttpExceptions: true });
    if (res.getResponseCode() !== 200) throw new Error(collection + ' 읽기 실패 (코드 ' + res.getResponseCode() + ')');
    var body = JSON.parse(res.getContentText());
    (body.documents || []).forEach(function (d) {
      var o = fromFields_(d.fields || {});
      if (!o.id) o.id = d.name.split('/').pop();
      out.push(o);
    });
    pageToken = body.nextPageToken || '';
  } while (pageToken);
  return collection === 'groups' ? dropStrayGroups_(out) : out;
}
/* 실수로 만든 빈 기본 목장('2026_g01' 같은 빈 '1목장'~'13목장')은 시트·알림에서 빼요 (앱과 같은 규칙).
 * 연도 표시가 없는 예전 목장이 같은 해에 있을 때, 이름이 'N목장'이고 목자·명단이 모두 비어 있을 때만. */
function dropStrayGroups_(groups) {
  return groups.filter(function (g) {
    var stray = /^\d{4}_g\d\d$/.test(String(g.id || '')) && /^\d+목장$/.test(String(g.name || '')) && !g.leader && !(g.members || []).length
      && groups.some(function (o) { return !o.year && groupYear(o) === Number(g.year); });
    return !stray;
  });
}

// Firestore가 주는 {stringValue: ...} 형식을 보통 값으로 바꿔요
function fromValue_(v) {
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('timestampValue' in v) return v.timestampValue;
  if ('nullValue' in v) return null;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(fromValue_);
  if ('mapValue' in v) return fromFields_(v.mapValue.fields || {});
  return null;
}
function fromFields_(f) {
  var o = {};
  Object.keys(f).forEach(function (k) { o[k] = fromValue_(f[k]); });
  return o;
}

/* ---------- 표 만들기 (시트와 무관한 순수 계산: 테스트 대상) ---------- */
function sundaysOfMonth_(ym) {
  var y = Number(ym.slice(0, 4)), m = Number(ym.slice(5, 7)) - 1, out = [];
  for (var d = 1; d <= 31; d++) {
    var dt = new Date(Date.UTC(y, m, d));
    if (dt.getUTCMonth() !== m) break;
    if (dt.getUTCDay() === 0) out.push(ym + '-' + (d < 10 ? '0' : '') + d);
  }
  return out;
}

// welcomes(선택): 새가족팀·출결버스 출석 체크, members(선택): 교인 명단 → '출'(현장 출석) 표시와 '기타' 줄
// withRoster(선택): true면 '기타' 줄에 출석 기록이 없어도 어느 목장에도 없는 교인(떠남 제외)을 모두 넣어요
// otherLabel: 목장 줄에 없는 사람이 들어가는 줄의 목장 칸 이름 (기본 '기타')
function buildGrid(groups, records, title, welcomes, members, withRoster, otherLabel) {
  welcomes = welcomes || [];
  var uniq = members ? uniqueNames(members) : {};
  var welBy = {};
  welcomes.forEach(function (w) { if (w.date && Object.keys(w.checked || {}).length) welBy[w.date] = w.checked; });
  var sorted = groups.slice().sort(function (a, b) {
    var oa = a.order == null ? 99 : a.order, ob = b.order == null ? 99 : b.order;
    return oa - ob || String(a.name).localeCompare(String(b.name), 'ko', { numeric: true });
  });

  // 기록 찾기: byKey[날짜|목장id]
  var byKey = {}, lastDate = '';
  records.forEach(function (r) {
    if (!r.date || !r.gid) return;
    byKey[r.date + '|' + r.gid] = r;
    if (r.date > lastDate) lastDate = r.date;
  });
  Object.keys(welBy).forEach(function (d) { if (d > lastDate) lastDate = d; });

  // 행: 목장 순서대로 현재 명단 + (명단에서 빠졌지만 기록에 있는 사람)
  var rows = [], seenGroup = {};
  var midOf = {};   // '목장id|이름' → 교인 id (목장 명단 연결 → 출석 기록 → 교인 명단에 하나뿐인 이름 순)
  groups.forEach(function (g) { (g.members || []).forEach(function (m) { if (m.mid) midOf[g.id + '|' + m.name] = m.mid; }); });
  records.forEach(function (r) { Object.keys(r.ids || {}).forEach(function (n) { if (!midOf[r.gid + '|' + n]) midOf[r.gid + '|' + n] = r.ids[n]; }); });
  function addGroup(gid, name, roster) {
    seenGroup[gid] = true;
    var names = roster.slice(), have = {}, alias = {}, byClean = {};
    names.forEach(function (n) { have[n] = true; alias[n] = [n]; if (!byClean[cleanName(n)]) byClean[cleanName(n)] = n; });
    records.forEach(function (r) {
      if (r.gid !== gid) return;
      [].concat(r.present || [], r.worship || [], r.absent || []).forEach(function (n) {
        if (have[n]) return;
        have[n] = true;
        var same = byClean[cleanName(n)];                          // '나하늘'과 '나하늘(군)'은 한 줄로
        if (same) { alias[same].push(n); return; }
        names.push(n); alias[n] = [n]; byClean[cleanName(n)] = n;
      });
    });
    names.forEach(function (n) {
      var mid = midOf[gid + '|' + n] || uniq[n] || uniq[cleanName(n)] || '';
      alias[n].forEach(function (a) { if (!mid) mid = midOf[gid + '|' + a] || ''; });
      rows.push({ gid: gid, group: name, name: n, names: alias[n], mid: mid });
    });
  }
  sorted.forEach(function (g) {
    addGroup(g.id, g.name, (g.members || []).map(function (m) { return m.name; }));
  });
  // 목장 목록에 없는 기록(삭제된 목장, 다른 해 목장)도 기록에 남은 목장 이름 그대로 아래에 남겨요
  records.forEach(function (r) {
    if (r.gid && !seenGroup[r.gid]) addGroup(r.gid, r.groupName || '이름 없는 목장', []);
  });
  // 어느 목장 줄에도 없는 사람 → 목장 열 '기타' 줄로 (현장 출석한 사람 + withRoster면 목장 없는 교인 모두)
  // 목자는 '기타'에 넣지 않아요(교적부에만 있어요)
  var rowMid = {}, leaderName = {};
  groups.forEach(function (g) { var ln = groupLeader(g, uniq); if (ln) { leaderName[ln] = true; if (uniq[ln]) rowMid[uniq[ln]] = true; } });
  rows.forEach(function (row) { if (row.mid) rowMid[row.mid] = true; });
  var extra = {}, extraOrder = [], isMember = {};
  (members || []).forEach(function (m) { if ((m.status || 'active') !== 'left') isMember[m.id] = true; });
  Object.keys(welBy).sort().forEach(function (d) {
    Object.keys(welBy[d]).forEach(function (id) {
      if (rowMid[id] || extra[id] || leaderName[welBy[d][id].name]) return;
      if (withRoster && members && !isMember[id]) return;   // 올해 표에는 지금 교인만 (지운 사람·졸업생은 빼요)
      extra[id] = welBy[d][id].name || id; extraOrder.push(id);
    });
  });
  if (withRoster && members) {
    var dups = dupNameSet(members);
    members.forEach(function (m) {
      if (!m.id || rowMid[m.id] || extra[m.id] || (m.status || 'active') === 'left') return;
      extra[m.id] = nameLabel(m, dups); extraOrder.push(m.id);
    });
  }
  extraOrder.sort(function (a, b) { return String(extra[a]).localeCompare(String(extra[b]), 'ko'); })
    .forEach(function (id) { rows.push({ gid: '_none', group: otherLabel || '기타', name: extra[id], mid: id }); });

  // 열: 기록이 있는 달마다 그 달의 주일 + (주일이 아닌 날 기록), 마지막 기록 날짜까지
  var months = {};
  records.forEach(function (r) { if (r.date) months[r.date.slice(0, 7)] = true; });
  Object.keys(welBy).forEach(function (d) { months[d.slice(0, 7)] = true; });
  var blocks = Object.keys(months).sort().map(function (ym) {
    var dates = {};
    sundaysOfMonth_(ym).forEach(function (d) { if (d <= lastDate) dates[d] = true; });
    records.forEach(function (r) { if (r.date && r.date.slice(0, 7) === ym) dates[r.date] = true; });
    Object.keys(welBy).forEach(function (d) { if (d.slice(0, 7) === ym) dates[d] = true; });
    return { ym: ym, dates: Object.keys(dates).sort() };
  });

  // 분기(3달)가 끝나는 달 뒤에 '분기 결산' 두 칸(사람별 출석일수·출석률)을 넣어요
  var width = FIRST_DATA_COL, sums = [];
  var qOf = function (ym) { return Math.floor((Number(ym.slice(5, 7)) - 1) / 3) + 1; };
  blocks.forEach(function (b, i) {
    b.col = width; width += b.dates.length;
    var next = blocks[i + 1];
    if (!next || next.ym.slice(0, 4) !== b.ym.slice(0, 4) || qOf(next.ym) !== qOf(b.ym)) {
      var q = qOf(b.ym), qDates = [];
      blocks.forEach(function (x) { if (x.ym.slice(0, 4) === b.ym.slice(0, 4) && qOf(x.ym) === q) qDates = qDates.concat(x.dates); });
      sums.push({ q: q, col: width, dates: qDates }); width += 2;
    }
    if (i < blocks.length - 1) width += 1;
  });

  var header1 = new Array(width).fill(''), header2 = new Array(width).fill(''), header3 = new Array(width).fill(''), header4 = new Array(width).fill('');
  header1[0] = title || '청년부 출석현황'; header2[0] = '목장'; header2[1] = '이름';
  header3[0] = '전체'; header3[1] = '총 참석';
  header4[0] = '전체'; header4[1] = '방문자 수';
  blocks.forEach(function (b) {
    header1[b.col] = b.ym.slice(0, 4) + '년 ' + Number(b.ym.slice(5, 7)) + '월';
    b.dates.forEach(function (d, j) {
      header2[b.col + j] = Number(d.slice(5, 7)) + '/' + Number(d.slice(8, 10));
      // 방문자 수 = 그날 모든 목장이 적은 방문자 이름 수의 합계 (총 참석은 아래에서 표를 다 채운 뒤 세요)
      var guests = 0, any = !!welBy[d];
      records.forEach(function (r) {
        if (r.date !== d) return;
        any = true; guests += (r.guests || []).length;
      });
      header4[b.col + j] = any ? guests : '';
    });
  });

  sums.forEach(function (sm) {
    header1[sm.col] = sm.q + '분기 결산'; header2[sm.col] = '출석일수'; header2[sm.col + 1] = '출석률';
  });
  var values = [header1, header2, header3, header4];
  var hasData = {};
  blocks.forEach(function (b) { b.dates.forEach(function (d) { if (welBy[d]) hasData[d] = true; }); });
  records.forEach(function (r) { if (r.date) hasData[r.date] = true; });
  rows.forEach(function (row) {
    var line = new Array(width).fill('');
    line[0] = row.group; line[1] = row.name;
    blocks.forEach(function (b) {
      b.dates.forEach(function (d, j) {
        // O·△는 목자 체크 그대로. 목자가 X거나 기록이 없어도 현장 출석(새가족팀·출결버스)이 있으면 '출'
        var r = byKey[d + '|' + row.gid], here = !!(row.mid && welBy[d] && welBy[d][row.mid]), v = '';
        var inList = function (list) { return (row.names || [row.name]).some(function (n) { return (list || []).indexOf(n) >= 0; }); };
        if (r && inList(r.present)) v = 'O';
        else if (r && inList(r.worship)) v = '△';
        else if (here) v = '출';
        else if (r && inList(r.absent)) v = 'X';
        line[b.col + j] = v;
      });
    });
    // 분기 결산: 그 분기에 기록이 있는 주일 중 O·△·출로 나온 날 수, 출석률 = 출석일수 ÷ 기록 있는 주일 수
    sums.forEach(function (sm) {
      var n = 0, t = 0;
      sm.dates.forEach(function (d) {
        if (!hasData[d]) return;
        t++;
        var b = blocks.filter(function (x) { return x.dates.indexOf(d) >= 0; })[0], v = line[b.col + b.dates.indexOf(d)];
        if (v === 'O' || v === '△' || v === '출') n++;
      });
      line[sm.col] = t ? n : ''; line[sm.col + 1] = t ? Math.round(n / t * 100) + '%' : '';
    });
    values.push(line);
  });

  // 총 참석 = 그날 O·△·출로 표시된 사람 수 (목자 체크와 현장 출석 중 한 곳이라도 = 공식 출석)
  blocks.forEach(function (b) {
    b.dates.forEach(function (d, j) {
      var c = b.col + j, n = 0;
      if (!hasData[d]) return;
      values.slice(HEADER_ROWS).forEach(function (line) { if (line[c] === 'O' || line[c] === '△' || line[c] === '출') n++; });
      header3[c] = n;
    });
  });

  // 같은 목장이 이어지는 행 묶음 (A열 병합용). start는 values 안의 행 번호(0부터)
  var groupRuns = [];
  rows.forEach(function (row, i) {
    var last = groupRuns[groupRuns.length - 1];
    if (last && last.gid === row.gid) last.span++;
    else groupRuns.push({ gid: row.gid, start: i + HEADER_ROWS, span: 1 });
  });

  return {
    values: values, width: width,
    months: blocks.map(function (b) { return { col: b.col, span: b.dates.length, title: header1[b.col] }; }),
    quarters: sums.map(function (sm) { return { col: sm.col, span: 2, title: header1[sm.col] }; }),
    groupRuns: groupRuns.map(function (g) { return { start: g.start, span: g.span }; })
  };
}

/* ---------- 시트에 쓰기 ---------- */
function writeSheet_(grid, sheetName) {
  var ss = SpreadsheetApp.getActive();
  var sh = ss.getSheetByName(sheetName) || ss.insertSheet(sheetName);
  sh.clear(); sh.clearConditionalFormatRules();
  sh.getRange(1, 1, sh.getMaxRows(), sh.getMaxColumns()).breakApart();
  // 고정된 줄과 고정 안 된 줄은 병합할 수 없어서, 먼저 고정을 풀고 맨 끝에 다시 고정해요
  sh.setFrozenRows(0); sh.setFrozenColumns(0);

  var v = grid.values, rows = v.length, cols = Math.max(grid.width, 2);
  if (sh.getMaxColumns() < cols) sh.insertColumnsAfter(sh.getMaxColumns(), cols - sh.getMaxColumns());
  sh.getRange(1, 1, rows, cols).setValues(v);

  sh.getRange(1, 2).setValue('업데이트 ' + Utilities.formatDate(new Date(), 'Asia/Seoul', 'M/d HH:mm')).setFontColor('#5b6b62');
  sh.getRange(1, 1).setFontWeight('bold');
  if (sh.getMaxColumns() >= cols) sh.getRange(2, 1).setNote('O 목장모임까지 · △ 예배만 · 출 현장 출석(새가족팀·출결버스) · X 결석');
  grid.months.forEach(function (m) {
    var r = sh.getRange(1, m.col + 1, 1, m.span);
    if (m.span > 1) r.merge();
    r.setHorizontalAlignment('center').setFontWeight('bold').setBackground('#1f5c3f').setFontColor('#ffffff');
  });
  (grid.quarters || []).forEach(function (q) {   // 분기 결산 칸: 머리글을 다른 색으로, 너비 넉넉하게
    sh.getRange(1, q.col + 1, 1, 2).merge().setHorizontalAlignment('center').setFontWeight('bold').setBackground('#8a5a00').setFontColor('#ffffff');
  });
  sh.getRange(2, 1, 1, cols).setFontWeight('bold').setBackground('#f3f6f2').setHorizontalAlignment('center');
  sh.getRange(3, 1, 1, cols).setFontWeight('bold').setBackground('#cfe6d6').setFontColor('#1f5c3f').setHorizontalAlignment('center');
  sh.getRange(4, 1, 1, cols).setFontWeight('bold').setBackground('#fff4dd').setFontColor('#8a5a00').setHorizontalAlignment('center');
  sh.getRange(3, 1, 2, 1).merge().setVerticalAlignment('middle');   // A3:A4 '전체' 한 칸
  // 같은 목장명은 A열에서 세로로 합쳐서 보기 편하게
  grid.groupRuns.forEach(function (g) {
    var r = sh.getRange(g.start + 1, 1, g.span, 1);
    if (g.span > 1) r.merge();
    r.setVerticalAlignment('middle').setHorizontalAlignment('center').setFontWeight('bold');
  });
  sh.setFrozenRows(HEADER_ROWS); sh.setFrozenColumns(2);
  sh.setColumnWidth(1, 110); sh.setColumnWidth(2, 80);
  if (cols > 2) sh.setColumnWidths(3, cols - 2, 46);
  (grid.quarters || []).forEach(function (q) { sh.setColumnWidths(q.col + 1, 2, 64); sh.getRange(HEADER_ROWS + 1, q.col + 1, Math.max(1, rows - HEADER_ROWS), 2).setFontWeight('bold').setBackground('#fffaf0'); });

  if (rows > HEADER_ROWS && cols > 2) {
    var data = sh.getRange(HEADER_ROWS + 1, 3, rows - HEADER_ROWS, cols - 2);
    data.setHorizontalAlignment('center');
    var rule = function (text, bg, fg) {
      return SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo(text).setBackground(bg).setFontColor(fg).setRanges([data]).build();
    };
    sh.setConditionalFormatRules([rule('O', '#cfe6d6', '#1f5c3f'), rule('△', '#fff4dd', '#8a5a00'), rule('출', '#dbe9fb', '#1f4f8a'), rule('X', '#fbe3dc', '#b3402a')]);
  }
  return sh;
}

/* ---------- 교인 명단 가져오기 (한 번만 쓰는 기능) ----------
 * '전체인원' 탭(출결버스에서 내려받은 명단)을 앱의 교인 명단으로 옮겨요.
 *   members  : 이름, 출생연도, 목장 힌트(시트의 '학교' 칸), 등록일   → 앱에 로그인한 모두가 봄
 *   contacts : 전화번호, 주소, 생년월일, 메모                         → 새가족팀만 봄
 * 이미 앱에 있는 사람(같은 문서 이름)은 건드리지 않아요. 그래서 여러 번 눌러도 중복되지 않아요.
 * 스크립트 주인의 구글 로그인(관리자 권한)이 있어야 해요.
 */
var ROSTER_SHEET = '전체인원';

function importRoster() {
  var p = props_(), auth = auth_(p);
  if (!auth.admin) throw new Error('명단 가져오기는 스크립트 주인의 구글 로그인으로만 할 수 있어요.');
  var sh = SpreadsheetApp.getActive().getSheetByName(ROSTER_SHEET);
  if (!sh) throw new Error("'" + ROSTER_SHEET + "' 탭이 없어요.");
  var plan = rosterToDocs(sh.getDataRange().getValues());
  var have = {};
  listDocs_(p, auth, 'members').forEach(function (m) { have[m.id] = true; });
  var todo = plan.filter(function (x) { return !have[x.id]; });
  var base = 'projects/' + p.FIREBASE_PROJECT_ID + '/databases/(default)/documents/';
  for (var i = 0; i < todo.length; i += 200) {
    var writes = [];
    todo.slice(i, i + 200).forEach(function (x) {
      writes.push({ update: { name: base + 'members/' + x.id, fields: toFields_(x.member) }, currentDocument: { exists: false } });
      writes.push({ update: { name: base + 'contacts/' + x.id, fields: toFields_(x.contact) } });
    });
    var res = UrlFetchApp.fetch(docsUrl_(p).replace(/\/documents$/, '/documents:commit'), {
      method: 'post', contentType: 'application/json', headers: auth.headers, muteHttpExceptions: true,
      payload: JSON.stringify({ writes: writes })
    });
    if (res.getResponseCode() !== 200) throw new Error('명단 저장 실패 (코드 ' + res.getResponseCode() + ')');
  }
  var msg = '새로 ' + todo.length + '명을 앱에 넣었어요. (이미 있던 ' + (plan.length - todo.length) + '명은 그대로)';
  try { SpreadsheetApp.getActive().toast(msg, '교인 명단'); } catch (e) {}
  return msg;
}

// 전화번호: 시트에는 맨 앞 0이 빠져 있어요(1012345678) → 010-1234-5678
function formatPhone(v) {
  var d = String(v == null ? '' : v).replace(/[^0-9]/g, '');
  if (d.length === 10 && d.charAt(0) === '1') d = '0' + d;
  if (d.length === 11) return d.slice(0, 3) + '-' + d.slice(3, 7) + '-' + d.slice(7);
  if (d.length === 10) return d.slice(0, 3) + '-' + d.slice(3, 6) + '-' + d.slice(6);
  return d;
}
function ymd_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, 'Asia/Seoul', 'yyyy-MM-dd');
  var m = String(v == null ? '' : v).match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
  return m ? m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2) : '';
}
// 교인 문서 이름: m_생년월일_이름 (생일이 없으면 m_이름_줄번호). 앱에서 새로 등록할 때도 같은 규칙
function memberId(name, birth, row) {
  var n = String(name).replace(/[\/\s]+/g, '');
  return birth ? 'm_' + birth.replace(/-/g, '') + '_' + n : 'm_' + n + '_' + row;
}
// 시트 값 → 앱에 넣을 문서 목록 (시트·Firebase와 무관한 순수 계산: 테스트 대상)
function rosterToDocs(rows) {
  var head = (rows[0] || []).map(function (h) { return String(h).trim(); });
  var col = function (name) { return head.indexOf(name); };
  var c = { name: col('이름'), birth: col('생년월일'), hint: col('학교'), phone: col('학생전화'), addr: col('주소'), memo: col('메모'), reg: col('등록일') };
  if (c.name < 0) throw new Error("'이름' 칸을 찾지 못했어요.");
  var get = function (r, k) { return c[k] < 0 ? '' : r[c[k]]; };
  var out = [], seen = {};
  rows.slice(1).forEach(function (r, i) {
    var name = String(get(r, 'name') || '').trim();
    if (!name) return;
    var birth = ymd_(get(r, 'birth')), id = memberId(name, birth, i + 2);
    if (seen[id]) return; seen[id] = true;
    var member = { name: name, status: 'active', hint: String(get(r, 'hint') || '').trim().slice(0, 40), registeredAt: ymd_(get(r, 'reg')) };
    if (birth) member.birthYear = Number(birth.slice(0, 4));
    var contact = { phone: formatPhone(get(r, 'phone')), address: String(get(r, 'addr') || '').trim(), birth: birth, memo: String(get(r, 'memo') || '').trim() };
    out.push({ id: id, member: member, contact: contact });
  });
  return out;
}
function toValue_(v) {
  if (typeof v === 'number') return Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v };
  if (typeof v === 'boolean') return { booleanValue: v };
  if (Array.isArray(v)) return { arrayValue: { values: v.map(toValue_) } };            // 목장 명단(목원 목록)
  if (v && typeof v === 'object') return { mapValue: { fields: toFields_(v) } };
  return { stringValue: String(v == null ? '' : v) };
}
function toFields_(o) {
  var f = {};
  Object.keys(o).forEach(function (k) { f[k] = toValue_(o[k]); });
  return f;
}

/* ---------- 교적부 · 연도별 소속 탭 ---------- */
var BOOK_SHEET = '교적부', HISTORY_SHEET = '연도별 소속', MAIN_SHEET = '메인';
var STATUS_KO = { active: '재적', 'break': '장기결석자', left: '졸업' };
function ROSTER_HEAD(y) { return ['이름', '생년월일', '상태', y + ' 목장', '전화번호', '주소', '등록일', '메모', '군입대', '제대', '결혼', '목자 메모']; }
// 그 해 목장 배정: 교인 id → 목장 이름 (명단 연결 → 하나뿐인 이름, 목자는 '(목자)'). 앱의 yearAssign과 같은 규칙
function yearAssignMap(members, groups, y) {
  var uniq = uniqueNames(members), map = {};
  groups.filter(function (g) { return groupYear(g) === y; })
    .sort(function (a, b) { return (a.order == null ? 99 : a.order) - (b.order == null ? 99 : b.order); })
    .forEach(function (g) {
      (g.members || []).forEach(function (x) { var id = rosterMid(x, uniq); if (id && !map[id]) map[id] = g.name; });
      var ln = groupLeader(g, uniq), lid = ln && uniq[ln];
      if (lid && !map[lid]) map[lid] = g.name + '(목자)';
    });
  return map;
}
// 교적부: 상태(재적 → 장기결석자 → 졸업) · 이름 순 (순수 계산: 테스트 대상)
function buildRosterRows(members, contacts, groups, y, notes) {
  notes = notes || {};
  var asg = yearAssignMap(members, groups, y), dups = dupNameSet(members), order = { active: 0, 'break': 1, left: 2 };
  return members.filter(function (m) { return (m.status || 'active') !== 'left'; }).sort(function (a, b) {
    return (order[a.status || 'active'] - order[b.status || 'active']) || String(a.name).localeCompare(String(b.name), 'ko') || (a.birthYear || 0) - (b.birthYear || 0);
  }).map(function (m) {
    var c = contacts[m.id] || {}, st = m.status || 'active';
    return [nameLabel(m, dups), c.birth || (m.birthYear ? String(m.birthYear) : ''), STATUS_KO[st] || st,
      asg[m.id] || (st === 'left' ? '' : '미배정'), c.phone || '', c.address || '', m.registeredAt || '', c.memo || '']
      .concat([(notes[m.id] || {}).enlist || '', (notes[m.id] || {}).discharge || '', (notes[m.id] || {}).married || '', (notes[m.id] || {}).memo || '']);
  });
}
// 연도별 소속: 이름 | 상태 | 2026 | 2027 … (그 해 목장 명단 그대로라 지난해 소속이 바뀌지 않아요)
function buildHistoryTable(members, groups) {
  var years = {};
  groups.forEach(function (g) { years[groupYear(g)] = true; });
  years = Object.keys(years).map(Number).sort();
  var maps = years.map(function (y) { return yearAssignMap(members, groups, y); }), dups = dupNameSet(members);
  var rows = members.filter(function (m) { return (m.status || 'active') !== 'left'; }).sort(function (a, b) { return String(a.name).localeCompare(String(b.name), 'ko') || (a.birthYear || 0) - (b.birthYear || 0); })
    .map(function (m) { return [nameLabel(m, dups), STATUS_KO[m.status || 'active'] || ''].concat(maps.map(function (mp) { return mp[m.id] || ''; })); });
  return { head: ['이름', '상태'].concat(years.map(String)), rows: rows };
}
// 'YYYY 목장 편성' 탭: 목장 순서대로 목장 | 목자 | 이름 | 상태 (목자 줄이 맨 위)
var PLACE_SHEET = '목장 편성';
function placementYears(groups, thisYear) {
  var ys = {};
  groups.forEach(function (g) { var y = groupYear(g); if (y >= thisYear && (g.members || []).length + (g.leader ? 1 : 0)) ys[y] = true; });
  return Object.keys(ys).map(Number).sort();
}
function buildPlacementRows(members, groups, y) {
  var uniq = uniqueNames(members), dups = dupNameSet(members), byId = {}, rows = [];
  members.forEach(function (m) { byId[m.id] = m; });
  var label = function (id, n) { return id && byId[id] ? nameLabel(byId[id], dups) : n; };
  var st = function (id) { return id && byId[id] ? STATUS_KO[byId[id].status || 'active'] || '' : '교인 명단에 없음'; };
  groups.filter(function (g) { return groupYear(g) === y; })
    .sort(function (a, b) { return (a.order == null ? 99 : a.order) - (b.order == null ? 99 : b.order) || String(a.name).localeCompare(String(b.name), 'ko'); })
    .forEach(function (g) {
      var ln = groupLeader(g, uniq), lid = ln && uniq[ln];
      if (ln) rows.push([g.name, ln, label(lid, ln) + ' (목자)', st(lid)]);
      (g.members || []).forEach(function (x) { var id = rosterMid(x, uniq); if (ln && id && id === lid) return; rows.push([g.name, ln, label(id, x.name), st(id)]); });
    });
  return rows;
}
// 표 하나를 통째로 다시 써요: 1줄 제목·업데이트 시각, 2줄 머리글, 3줄부터 내용 (새 탭은 맨 뒤에)
function writeTable_(name, title, head, rows) {
  var ss = SpreadsheetApp.getActive();
  var sh = ss.getSheetByName(name) || ss.insertSheet(name, ss.getSheets().length);
  sh.clear(); sh.setFrozenRows(0);
  var w = head.length;
  var v = [[title, ''], head].concat(rows.length ? rows : [['아직 내용이 없어요']]);
  v = v.map(function (r) { var x = r.slice(0, w); while (x.length < w) x.push(''); return x; });
  if (sh.getMaxColumns() < w) sh.insertColumnsAfter(sh.getMaxColumns(), w - sh.getMaxColumns());
  sh.getRange(1, 1, v.length, w).setNumberFormat('@').setValues(v);
  sh.getRange(1, 1).setFontWeight('bold').setFontSize(14);
  sh.getRange(1, 2).setValue('업데이트 ' + Utilities.formatDate(new Date(), 'Asia/Seoul', 'M/d HH:mm')).setFontColor('#5b6b62');
  sh.getRange(2, 1, 1, w).setFontWeight('bold').setBackground('#1f5c3f').setFontColor('#ffffff');
  sh.setFrozenRows(2);
  return sh;
}

/* ---------- '메인' ↔ 앱 교인 명단 동기화 ----------
 * '메인' 탭(전체 청년부 교적부)이 기준이에요. 1시간마다(그리고 앱에서 저장할 때마다):
 *   1) 메인에 있는데 앱에 없는 사람 → 앱 교인 명단에 추가 (재적)
 *   2) 연락처·주소: 지난번 맞춘 값과 비교해서 시트에서 바뀌었으면 시트 → 앱, 앱에서만 바뀌었으면 앱 → 시트
 *   3) 앱에서 새가족 등록한 사람이 메인에 없으면 → 메인 맨 아래에 한 줄 추가 (비고 '앱에서 등록')
 *   4) 사진: 메인 '사진' 칸의 셀 이미지(또는 링크)를 내려받아 앱에 그림 그대로 저장, 앱에서 올린 사진은 메인 사진 칸이 비어 있으면 넣어요
 * 같은 사람인지는 이름+생년월일로 알아봐요(생년월일이 없으면 이름이 하나뿐일 때만).
 */
function mainCols_(head) {
  head = head.map(function (h) { return String(h == null ? '' : h).replace(/\s/g, ''); });
  var f = function (names) { for (var i = 0; i < names.length; i++) { var k = head.indexOf(names[i]); if (k >= 0) return k; } return -1; };
  var name = f(['이름', '성명']);
  return { name: name >= 0 ? name : 0, birth: f(['생년월일']), phone: f(['연락처', '전화번호']), addr: f(['주소']), reg: f(['등록일']),
    photo: f(['사진']), note: f(['비고', '메모']), gender: f(['성별']), status: f(['상태']), width: head.length };
}
// 이름 뒤 두 자리가 생년 두 자리와 같으면 떼어 내요 (동명이인 표시용으로 붙인 숫자)
function baseName_(name, birth) {
  var m = String(name).match(/^(.*\D)(\d{2})$/);
  return m && birth && String(birth).slice(2, 4) === m[2] ? m[1] : name;
}
function normAddr_(v) { return String(v == null ? '' : v).replace(/\s+/g, ' ').trim(); }
// 순수 계산(테스트 대상): 무엇을 바꿀지 계획만 세워요
// '메인' 상태 칸 글자 → 앱 상태 (모르는 글자·빈칸은 '')
function statusFromKo_(v) {
  var t = String(v == null ? '' : v).replace(/\s/g, '');
  return t === '재적' ? 'active' : /^(장기결석|장기결석자|휴원|휴원생)$/.test(t) ? 'break' : /^(졸업|졸업생|퇴원|퇴원생)$/.test(t) ? 'left' : '';
}
function planMainSync(rows, members, contacts, base) {
  base = base || {};
  var c = mainCols_(rows[0] || []), byId = {}, nameCnt = {}, plan = { creates: [], contacts: [], cells: [], appends: [], base: {}, matched: {}, memberFields: [], retire: [] };
  members.forEach(function (m) { byId[m.id] = m; if ((m.status || 'active') !== 'left') nameCnt[m.name] = (nameCnt[m.name] || []).concat([m.id]); });
  var get = function (r, k) { return c[k] < 0 ? '' : r[c[k]]; };
  rows.slice(1).forEach(function (r, i) {
    var name = String(get(r, 'name') == null ? '' : get(r, 'name')).trim();
    if (!name || name === '이름') return;
    var birth = ymd_(get(r, 'birth'));
    name = baseName_(name, birth);                             // '나동명01'(생년 두 자리를 붙인 이름) → '나동명'
    var id = birth ? memberId(name, birth) : '';
    if (!id || !byId[id]) {                                   // 생년월일이 없거나 다르게 적혔으면, 이름이 하나뿐일 때만 같은 사람
      var same = nameCnt[name] || [];
      var cb = (contacts[same[0]] || {}).birth;
      if (same.length === 1 && (!birth || !cb || cb === birth)) id = same[0];
      else if (!id) id = 'm_' + name.replace(/[\/\s]+/g, '') + '_main';
    }
    if (plan.matched[id]) return;                              // 같은 사람이 두 줄이면 위의 줄만
    plan.matched[id] = { row: i + 2 };
    var sp = formatPhone(get(r, 'phone')), sa = normAddr_(get(r, 'addr'));
    var sg = normGender(get(r, 'gender')), sst = c.status >= 0 ? statusFromKo_(get(r, 'status')) : '';
    if (!byId[id]) {
      if (sst === 'left') return;                                // 졸업이라고 적힌 새 사람은 만들지 않아요
      var mem = { name: name, status: sst || 'active', hint: '', registeredAt: ymd_(get(r, 'reg')) };
      if (birth) mem.birthYear = Number(birth.slice(0, 4));
      if (sg) mem.gender = sg;
      plan.creates.push({ id: id, member: mem, contact: { phone: sp, address: sa, birth: birth, memo: '' } });
      plan.base[id] = { phone: sp, address: sa, status: mem.status };
      if (c.status >= 0 && !sst) plan.cells.push({ row: i + 2, col: c.status + 1, value: STATUS_KO[mem.status] });
      return;
    }
    // 성별: 메인 → 앱 (앱에서는 바꾸지 않아요)
    var mf = {};
    if (sg && sg !== (byId[id].gender || '')) mf.gender = sg;
    // 상태: 연락처처럼 지난번 맞춘 값과 비교 (시트에서 바뀜 → 시트, 앱에서만 바뀜 → 앱 값을 시트에 적어요)
    var ast = byId[id].status || 'active', bst = base[id] && base[id].status, fst = ast;
    if (c.status >= 0) {
      if (sst && (!bst || sst !== bst)) fst = sst;
      if (STATUS_KO[fst] !== String(get(r, 'status') == null ? '' : get(r, 'status')).trim()) plan.cells.push({ row: i + 2, col: c.status + 1, value: STATUS_KO[fst] });
      if (fst !== ast) mf.status = fst;
    }
    if (Object.keys(mf).length) plan.memberFields.push({ id: id, fields: mf });
    if (fst === 'left') plan.retire.push({ id: id, row: i + 2 });   // 졸업 → '졸업생' 탭으로 옮겨요
    var ac = contacts[id] || {}, ap = formatPhone(ac.phone), aa = normAddr_(ac.address), b = base[id];
    var fp = ap, fa = aa;
    var pick = function (sv, av, bv, col, set) {
      if (!b) { if (sv) return sv; if (av && col >= 0) plan.cells.push({ row: i + 2, col: col + 1, value: set(av) }); return av; }
      if (sv !== bv) return sv;                                    // 시트에서 바뀜 → 시트가 이겨요
      if (av !== bv && col >= 0) plan.cells.push({ row: i + 2, col: col + 1, value: set(av) });   // 앱에서만 바뀜 → 시트에 적어요
      return av;
    };
    fp = pick(sp, ap, b && b.phone, c.phone, function (v) { return "'" + v.replace(/-/g, ''); });   // ' 붙여서 글자로(앞의 0 유지)
    fa = pick(sa, aa, b && b.address, c.addr, function (v) { return v; });
    if (fp !== ap || fa !== aa || (birth && !ac.birth)) plan.contacts.push({ id: id, contact: { phone: fp, address: fa, birth: ac.birth || birth, memo: ac.memo || '' } });
    plan.base[id] = { phone: fp, address: fa, status: fst };
  });
  // 지난번엔 메인에 있었는데 이번엔 없는 사람 = 메인에서 줄을 지운 사람: 기억해 두고(removed) 다시 붙이지 않아요
  Object.keys(base).forEach(function (id) {
    if (plan.matched[id] || !byId[id]) return;
    var o = {}; Object.keys(base[id] || {}).forEach(function (k) { o[k] = base[id][k]; }); o.removed = true;
    plan.base[id] = o;
  });
  // 앱에서 새가족으로 등록했는데 메인에 없는 사람 → 메인에 한 줄
  members.forEach(function (m) {
    if (!m.isNew || plan.matched[m.id] || (m.status || 'active') === 'left' || base[m.id]) return;
    var ac = contacts[m.id] || {}, line = new Array(Math.max(c.width, 1)).fill('');
    line[c.name] = m.name;
    if (c.birth >= 0) line[c.birth] = ac.birth || '';
    if (c.phone >= 0) line[c.phone] = ac.phone ? "'" + formatPhone(ac.phone).replace(/-/g, '') : '';
    if (c.addr >= 0) line[c.addr] = ac.address || '';
    if (c.reg >= 0) line[c.reg] = m.registeredAt || '';
    if (c.note >= 0) line[c.note] = '앱에서 등록' + (ac.memo ? ' · ' + ac.memo : '');
    if (c.status >= 0) line[c.status] = STATUS_KO[m.status || 'active'];
    if (c.gender >= 0 && m.gender) line[c.gender] = m.gender;
    plan.appends.push({ id: m.id, line: line });
    plan.base[m.id] = { phone: formatPhone(ac.phone), address: normAddr_(ac.address), status: m.status || 'active' };
  });
  return plan;
}
// 지난번 맞춘 값은 스크립트 속성에 나눠 저장해요(한 칸 9KB 제한)
function loadMainBase_() {
  var sp = PropertiesService.getScriptProperties(), n = Number(sp.getProperty('MAIN_BASE_N') || 0), txt = '';
  for (var i = 0; i < n; i++) txt += sp.getProperty('MAIN_BASE_' + i) || '';
  try { return txt ? JSON.parse(txt) : null; } catch (e) { return null; }
}
function saveMainBase_(obj) {
  var sp = PropertiesService.getScriptProperties(), txt = JSON.stringify(obj), n = Math.ceil(txt.length / 8000);
  for (var i = 0; i < n; i++) sp.setProperty('MAIN_BASE_' + i, txt.slice(i * 8000, (i + 1) * 8000));
  sp.setProperty('MAIN_BASE_N', String(n));
}
function syncMain_(p, token, members, ctx) {
  var ss = SpreadsheetApp.getActive(), sh = ss.getSheetByName(MAIN_SHEET);
  var rows = sh.getDataRange().getValues();
  if (rows.length < 1) return false;
  var contacts = {};
  listDocs_(p, token, 'contacts').forEach(function (x) { contacts[x.id] = x; });
  var base = loadMainBase_();
  var plan = planMainSync(rows, members, contacts, base);
  var docBase = 'projects/' + p.FIREBASE_PROJECT_ID + '/databases/(default)/documents/', writes = [];
  plan.creates.forEach(function (x) {
    writes.push({ update: { name: docBase + 'members/' + x.id, fields: toFields_(x.member) }, currentDocument: { exists: false } });
    writes.push({ update: { name: docBase + 'contacts/' + x.id, fields: toFields_(x.contact) } });
  });
  plan.contacts.forEach(function (x) { writes.push({ update: { name: docBase + 'contacts/' + x.id, fields: toFields_(x.contact) } }); });
  plan.memberFields.forEach(function (x) {   // 성별·상태만 바꿔요(다른 칸은 그대로)
    writes.push({ update: { name: docBase + 'members/' + x.id, fields: toFields_(x.fields) }, updateMask: { fieldPaths: Object.keys(x.fields) }, currentDocument: { exists: true } });
  });
  // 사진: 메인 '사진' 칸의 그림을 스크립트가 직접 내려받아 앱에 그림 그대로 저장해요(시트가 주는 그림 주소는 금방 만료돼서)
  //   앱에서 새가족팀이 올린 사진은 그대로 두고, 메인 사진 칸이 비어 있으면 그 사진을 메인에 넣어요
  var c = mainCols_(rows[0]), photoWrites = [];
  // 사진은 자주 안 바뀌어서 하루에 한 번만 맞춰요(사진 목록 읽기가 읽기 한도를 많이 써요).
  //   '메인 사진 다시 불러오기'를 눌렀거나, 지난번에 다 못 받았으면 바로 해요
  var psp = PropertiesService.getScriptProperties();
  var photoDue = !!psp.getProperty('PHOTO_REFRESH') || !!psp.getProperty('PHOTO_PENDING')
    || Date.now() - Number(psp.getProperty('PHOTO_SYNC_AT') || 0) > PHOTO_SYNC_GAP_MS;
  if (c.photo >= 0 && photoDue) {
    var photos = {};
    listDocs_(p, token, 'photos').forEach(function (x) { photos[x.id] = x; });
    var cells = sh.getRange(1, c.photo + 1, rows.length, 1).getValues();
    var sp = PropertiesService.getScriptProperties(), force = sp.getProperty('PHOTO_REFRESH') || '', started = Date.now(), left = 0;
    Object.keys(plan.matched).forEach(function (id) {
      var r = plan.matched[id].row, v = cells[r - 1] && cells[r - 1][0], url = '', isImg = false;
      if (v && typeof v === 'object' && typeof v.getContentUrl === 'function') { isImg = true; try { url = v.getContentUrl() || ''; } catch (e) { url = ''; } }
      else if (/^https:\/\//.test(String(v || ''))) url = String(v);
      var cur = photos[id] || {};
      if (!url) {
        if (!v && cur.data && !cur.main) {   // 앱에서 올린 사진 → 메인 사진 칸이 비어 있으면 넣어요
          try { sh.getRange(r, c.photo + 1).setValue(SpreadsheetApp.newCellImage().setSourceUrl(cur.data).build()); } catch (e) { console.error('사진 넣기 실패: ' + e); }
        }
        return;
      }
      if (!(plan.creates.some(function (x) { return x.id === id; }) || byIdExists_(members, id))) return;
      if (cur.data && !cur.main) return;                                   // 앱에서 올린 사진이 먼저
      if (cur.big && !(force && String(cur.updatedAt || '') < force)) { photoWrites.push({ update: { name: docBase + 'photos/' + id, fields: toFields_({ data: '', url: url.slice(0, 2000), main: true, big: true, updatedAt: new Date().toISOString() }) } }); return; }   // 너무 큰 사진은 새 주소만
      if ((cur.data || cur.parts) && cur.main && !(force && String(cur.updatedAt || '') < force)) return;   // 이미 받아 둠
      if (Date.now() - started > (force ? 200000 : 90000)) { left++; return; }   // 오래 걸리면 나머지는 다음 업데이트에
      var got = fetchPhotoData_(url);
      if (!got) return;
      var now = new Date().toISOString(), f;
      if (got.big) f = { data: '', url: url.slice(0, 2000), main: true, big: true, updatedAt: now };
      else if (got.data.length <= PHOTO_PART) f = { data: got.data, url: '', main: true, updatedAt: now };
      else {                                                             // 큰 사진: 조각으로 나눠 저장, 앱이 합쳐서 보여 줘요
        var n = Math.ceil(got.data.length / PHOTO_PART);
        for (var k = 0; k < n; k++) photoWrites.push({ update: { name: docBase + 'photos/' + id + '__p' + (k + 1), fields: toFields_({ data: got.data.slice(k * PHOTO_PART, (k + 1) * PHOTO_PART), updatedAt: now }) } });
        f = { data: '', url: '', parts: n, main: true, updatedAt: now };
      }
      photoWrites.push({ update: { name: docBase + 'photos/' + id, fields: toFields_(f) } });
      flushPhotos_(p, token, photoWrites, false);                          // 받은 만큼 바로바로 저장
    });
    if (force && !left) sp.deleteProperty('PHOTO_REFRESH');
    if (left) sp.setProperty('PHOTO_PENDING', '1');
    else { sp.deleteProperty('PHOTO_PENDING'); sp.setProperty('PHOTO_SYNC_AT', String(Date.now())); }
  }
  for (var i = 0; i < writes.length; i += 400) {
    var res = UrlFetchApp.fetch(docsUrl_(p).replace(/\/documents$/, '/documents:commit'), {
      method: 'post', contentType: 'application/json', headers: token.headers, muteHttpExceptions: true, payload: JSON.stringify({ writes: writes.slice(i, i + 400) })
    });
    if (res.getResponseCode() !== 200) throw new Error('메인 → 앱 저장 실패 (코드 ' + res.getResponseCode() + ')');
  }
  flushPhotos_(p, token, photoWrites, true);
  plan.cells.forEach(function (x) { sh.getRange(x.row, x.col).setValue(x.value); });
  if (plan.appends.length) {
    var start = rows.length + 1;
    plan.appends.forEach(function (a, k) { sh.getRange(start + k, 1, 1, a.line.length).setValues([a.line]); });
  }
  if (plan.retire.length) retireMainRows_(sh, plan.retire);   // 줄을 지우면 아래 줄 번호가 바뀌어서 맨 마지막에
  saveMainBase_(plan.base);
  // 연락처를 하나도 안 바꿨으면, 방금 읽은 연락처를 뒤에서 그대로 써요
  if (ctx && !plan.creates.length && !plan.contacts.length) ctx.contacts = contacts;
  return plan.creates.length > 0;
}
// 메인 사진 칸의 그림 → { data: 'data:image/...;base64,...' } (너무 크면 { big: true }, 못 받으면 null)
//   시트가 주는 그림 주소는 크기 줄이기가 안 되고(403) 금방 만료돼요. 원래 크기 그대로 받아요
var PHOTO_SYNC_GAP_MS = 20 * 3600000;   // 사진 맞추기 간격(20시간)
var PHOTO_PART = 900000;      // 앱 문서 하나 1MB 제한 안쪽 → 이보다 크면 여러 조각(id__p1, id__p2 …)으로
var PHOTO_MAX_B64 = 6300000;  // 조각 7개까지(원래 사진 약 4.7MB). 더 크면 주소만
function fetchPhotoData_(url) {
  var tries = [true, false];   // 구글 로그인으로 먼저, 안 되면 그냥
  for (var i = 0; i < tries.length; i++) {
    try {
      var opt = { muteHttpExceptions: true, followRedirects: true };
      if (tries[i]) opt.headers = { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() };
      var res = UrlFetchApp.fetch(url, opt);
      if (res.getResponseCode() !== 200) continue;
      var blob = res.getBlob(), type = String(blob.getContentType() || '');
      if (!/^image\//.test(type)) continue;
      var b64 = Utilities.base64Encode(blob.getBytes());
      if (b64.length > PHOTO_MAX_B64) return { big: true };
      return { data: 'data:' + type + ';base64,' + b64 };
    } catch (e) { console.error('사진 받기 실패: ' + e); }
  }
  return null;
}
// 사진 저장: 3MB가 모이면(또는 마지막에) 한 번에 저장하고 목록을 비워요
function flushPhotos_(p, token, list, all) {
  var size = 0;
  list.forEach(function (w) { size += JSON.stringify(w).length; });
  if (!list.length || (!all && size < 2500000)) return;
  var res = UrlFetchApp.fetch(docsUrl_(p).replace(/\/documents$/, '/documents:commit'), {
    method: 'post', contentType: 'application/json', headers: token.headers, muteHttpExceptions: true, payload: JSON.stringify({ writes: list }) });
  if (res.getResponseCode() !== 200) console.error('사진 저장 실패 (코드 ' + res.getResponseCode() + ')');
  list.length = 0;
}
// 메뉴: 메인 사진을 바꿨을 때 앱 사진도 모두 다시 받아요(오래 걸리면 다음 업데이트들에서 이어서)
function refreshMainPhotos() {
  PropertiesService.getScriptProperties().setProperty('PHOTO_REFRESH', new Date().toISOString());
  updateAttendanceSheet();
  try { SpreadsheetApp.getActive().toast('메인 사진을 다시 받았어요. 사진이 많으면 다음 업데이트에서 이어서 받아요.', '사진'); } catch (e) {}
}

// 졸업한 사람: '메인'의 그 줄을 '졸업생' 탭 맨 아래에 그대로 옮기고(맨 앞 칸에 옮긴 날), 메인에서는 지워요
var RETIRED_SHEET = '졸업생';
function retireMainRows_(sh, list) {
  var ss = SpreadsheetApp.getActive(), arc = ss.getSheetByName(RETIRED_SHEET), w = sh.getLastColumn();
  var head = sh.getRange(1, 1, 1, w).getValues()[0];
  if (!arc) { arc = ss.insertSheet(RETIRED_SHEET, ss.getSheets().length); arc.getRange(1, 1, 1, w + 1).setValues([['졸업 처리일'].concat(head)]).setFontWeight('bold'); arc.setFrozenRows(1); }
  var day = Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd');
  list.slice().sort(function (a, b) { return a.row - b.row; }).forEach(function (x) {
    var vals = sh.getRange(x.row, 1, 1, w).getValues()[0];
    arc.getRange(arc.getLastRow() + 1, 1, 1, w + 1).setValues([[day].concat(vals)]);
  });
  list.slice().sort(function (a, b) { return b.row - a.row; }).forEach(function (x) { sh.deleteRow(x.row); });
}

/* 한 번만 쓰는 정리: '나동명01'처럼 이름 뒤에 생년 두 자리가 붙은 채로 만들어진 교인을 원래 이름으로 합쳐요.
 *   같은 사람(이름+생년월일)이 이미 있으면 → 붙은 쪽을 지우고(연락처는 원래 쪽이 비어 있을 때만 옮겨요)
 *   없으면 → 원래 이름으로 새로 만들고 붙은 쪽을 지워요. 출석 기록은 건드리지 않아요. */
function planSuffixMerge(members, contacts, mainRows, groups) {
  var byId = {}, out = { creates: [], deletes: [], contactFix: [] };
  members.forEach(function (m) { byId[m.id] = m; });
  // 같은 이름이 앱에 둘인데 '메인'에는 한 명뿐이면 생년월일이 잘못 들어간 같은 사람: 목장 명단에 연결된 쪽(없으면 메인 생년월일 쪽)을 남기고
  // 생년월일을 '메인' 값으로 고쳐요
  if (mainRows && mainRows.length > 1) {
    var mc = mainCols_(mainRows[0]), inMain = {}, refs = {};
    mainRows.slice(1).forEach(function (r) {
      var b = mc.birth >= 0 ? ymd_(r[mc.birth]) : '', n = baseName_(String(r[mc.name] || '').trim(), b);
      if (n) (inMain[n] = inMain[n] || []).push(b);
    });
    (groups || []).forEach(function (g) { (g.members || []).forEach(function (x) { if (x.mid) refs[x.mid] = true; }); });
    var byName = {};
    members.forEach(function (m) { if ((m.status || 'active') !== 'left' && !/\d{2}$/.test(m.name)) (byName[m.name] = byName[m.name] || []).push(m); });
    Object.keys(byName).forEach(function (n) {
      var list = byName[n], mb = inMain[n];
      if (list.length !== 2 || !mb || mb.length !== 1 || !mb[0]) return;
      var keep = list.filter(function (m) { return refs[m.id]; })[0] || list.filter(function (m) { return (contacts[m.id] || {}).birth === mb[0]; })[0];
      if (!keep) return;
      var drop = list[0] === keep ? list[1] : list[0], kc = contacts[keep.id] || {}, dc = contacts[drop.id] || {};
      out.contactFix.push({ id: keep.id, contact: { phone: kc.phone || dc.phone || '', address: kc.address || dc.address || '', birth: mb[0], memo: kc.memo || dc.memo || '' } });
      out.deletes.push(drop.id);
    });
  }
  members.forEach(function (m) {
    var c = contacts[m.id] || {}, birth = c.birth || '';
    var base = baseName_(m.name, birth || (m.birthYear ? String(m.birthYear) + '-01-01' : ''));
    if (base === m.name || !birth) return;
    var baseId = memberId(base, birth);
    if (baseId === m.id) return;
    if (byId[baseId]) {
      var bc = contacts[baseId] || {};
      if ((!bc.phone && c.phone) || (!bc.address && c.address))
        out.contactFix.push({ id: baseId, contact: { phone: bc.phone || c.phone || '', address: bc.address || c.address || '', birth: bc.birth || birth, memo: bc.memo || c.memo || '' } });
    } else {
      var nm = {}; Object.keys(m).forEach(function (k) { if (k !== 'id') nm[k] = m[k]; }); nm.name = base;
      out.creates.push({ id: baseId, member: nm, contact: { phone: c.phone || '', address: c.address || '', birth: birth, memo: c.memo || '' } });
    }
    out.deletes.push(m.id);
  });
  return out;
}
function mergeSuffixDuplicates() {
  var p = props_(), auth = auth_(p);
  if (!auth.admin) throw new Error('스크립트 주인의 구글 로그인으로만 할 수 있어요.');
  var contacts = {};
  listDocs_(p, auth, 'contacts').forEach(function (c) { contacts[c.id] = c; });
  var sh = SpreadsheetApp.getActive().getSheetByName(MAIN_SHEET);
  var plan = planSuffixMerge(listDocs_(p, auth, 'members'), contacts, sh ? sh.getDataRange().getValues() : null, listDocs_(p, auth, 'groups'));
  var base = 'projects/' + p.FIREBASE_PROJECT_ID + '/databases/(default)/documents/', writes = [];
  plan.creates.forEach(function (x) {
    writes.push({ update: { name: base + 'members/' + x.id, fields: toFields_(x.member) }, currentDocument: { exists: false } });
    writes.push({ update: { name: base + 'contacts/' + x.id, fields: toFields_(x.contact) } });
  });
  plan.contactFix.forEach(function (x) { writes.push({ update: { name: base + 'contacts/' + x.id, fields: toFields_(x.contact) } }); });
  plan.deletes.forEach(function (id) { writes.push({ delete: base + 'members/' + id }); writes.push({ delete: base + 'contacts/' + id }); });
  if (writes.length) {
    var res = UrlFetchApp.fetch(docsUrl_(p).replace(/\/documents$/, '/documents:commit'), {
      method: 'post', contentType: 'application/json', headers: auth.headers, muteHttpExceptions: true, payload: JSON.stringify({ writes: writes })
    });
    if (res.getResponseCode() !== 200) throw new Error('정리 실패 (코드 ' + res.getResponseCode() + ')');
  }
  var msg = '합친 사람 ' + plan.deletes.length + '명 (새 이름으로 만든 사람 ' + plan.creates.length + '명)';
  try { SpreadsheetApp.getActive().toast(msg, '교인 정리'); } catch (e) {}
  return msg;
}
function byIdExists_(members, id) { return members.some(function (m) { return m.id === id; }); }

/* ---------- '메인'에서 지운 교인 → 앱에서도 지우기 ----------
 * '메인'이 기준이라, 메인에서 줄을 지운 사람(졸업생과 아직 메인에 안 들어간 새가족은 빼고)을 앱에서도 지워요.
 * 교인·연락처·사진·목원 정보를 지우고, 올해·다음 해 목장 명단에서도 빼요. 지난 출석 기록의 이름은 그대로 남아요.
 * 지우기 전에 이름과 인원수를 보여 주고 '예'를 눌러야 지워요. */
function planMainCleanup(rows, members, groups, thisYear, base) {
  base = base || {};
  var matched = planMainSync(rows, members, {}, {}).matched, out = { deletes: [], groupFix: [] };
  members.forEach(function (m) {
    // 앱에서 등록한 새가족은 메인에 한 번 들어갔다가 지워졌을 때만(아직 메인에 안 들어간 사람은 그대로)
    if (matched[m.id] || (m.status || 'active') === 'left' || (m.isNew && !base[m.id])) return;
    out.deletes.push(m);
  });
  var gone = {};
  out.deletes.forEach(function (m) { gone[m.id] = true; });
  var uniq = uniqueNames(members);
  (groups || []).forEach(function (g) {
    if (groupYear(g) < thisYear) return;   // 지난 연도 목장은 그때 기록 그대로
    var keep = (g.members || []).filter(function (x) { return !gone[rosterMid(x, uniq)]; });
    if (keep.length !== (g.members || []).length) out.groupFix.push({ id: g.id, members: keep });
  });
  return out;
}
function cleanupNotInMain() {
  var p = props_(), auth = auth_(p);
  if (!auth.admin) throw new Error('스크립트 주인의 구글 로그인으로만 할 수 있어요.');
  var ss = SpreadsheetApp.getActive(), sh = ss.getSheetByName(MAIN_SHEET);
  if (!sh) throw new Error("'" + MAIN_SHEET + "' 탭이 없어요.");
  var members = listDocs_(p, auth, 'members'), groups = listDocs_(p, auth, 'groups');
  var thisYear = Number(Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy'));
  var plan = planMainCleanup(sh.getDataRange().getValues(), members, groups, thisYear, loadMainBase_() || {});
  var ui = SpreadsheetApp.getUi(), dups = dupNameSet(members);
  if (!plan.deletes.length) { ui.alert('앱에만 있는 교인이 없어요.'); return '0명'; }
  var names = plan.deletes.map(function (m) { return nameLabel(m, dups); }).join(', ');
  var ok = ui.alert('메인에 없는 교인 ' + plan.deletes.length + '명을 앱에서 지울까요?',
    names + '\n\n연락처·주소·사진·목원 정보까지 지워지고 되돌릴 수 없어요. 지난 출석 기록의 이름은 남아요.', ui.ButtonSet.YES_NO);
  if (ok !== ui.Button.YES) return '취소';
  var base = 'projects/' + p.FIREBASE_PROJECT_ID + '/databases/(default)/documents/', writes = [];
  plan.deletes.forEach(function (m) {
    ['members', 'contacts', 'photos', 'notes'].forEach(function (col) { writes.push({ delete: base + col + '/' + m.id }); });
    for (var k = 1; k <= 7; k++) writes.push({ delete: base + 'photos/' + m.id + '__p' + k });   // 큰 사진 조각
  });
  plan.groupFix.forEach(function (g) {
    writes.push({ update: { name: base + 'groups/' + g.id, fields: toFields_({ members: g.members }) }, updateMask: { fieldPaths: ['members'] }, currentDocument: { exists: true } });
  });
  for (var i = 0; i < writes.length; i += 400) {
    var res = UrlFetchApp.fetch(docsUrl_(p).replace(/\/documents$/, '/documents:commit'), {
      method: 'post', contentType: 'application/json', headers: auth.headers, muteHttpExceptions: true, payload: JSON.stringify({ writes: writes.slice(i, i + 400) }) });
    if (res.getResponseCode() !== 200) throw new Error('지우기 실패 (코드 ' + res.getResponseCode() + ')');
  }
  var msg = plan.deletes.length + '명을 지웠어요.';
  try { ss.toast(msg, '교인 정리'); } catch (e) {}
  updateAttendanceSheet();
  return msg;
}

/* ---------- 목장 명단 이름 → 교인 자동 연결 ----------
 * 목자가 적은 이름이 교인과 연결 안 돼 있으면(목원 정보를 못 적어요) 스크립트가 찾아서 연결해요.
 *   '나하늘(군)'처럼 괄호 메모가 붙어도 같은 사람, 같은 이름이 둘이면 'YY년 목장배치' 탭에서 그 목장에 적힌
 *   '나동명05'처럼 생년 두 자리가 붙은 이름으로 누구인지 찾아요. 연결만 하고 이름·순서는 그대로 둬요. */
function placementLabels(rows) {   // 'YY년 목장배치' 표 → 목자 이름 → [이름…]
  var head = (rows[0] || []).map(function (h) { return String(h == null ? '' : h).replace(/\s/g, ''); });
  var gc = head.indexOf('목장'), nc = head.indexOf('이름'), out = {}, cur = '';
  if (gc < 0 || nc < 0) return out;
  rows.slice(1).forEach(function (r) {
    var g = String(r[gc] == null ? '' : r[gc]).split('\n')[0].trim();
    if (g) cur = g;
    var n = String(r[nc] == null ? '' : r[nc]).trim();
    if (cur && n) (out[cur] = out[cur] || []).push(n);
  });
  return out;
}
function planGroupLinks(groups, members, year, placement) {
  var uniq = uniqueNames(members), out = [];
  groups.filter(function (g) { return groupYear(g) === year; }).forEach(function (g) {
    var changed = false;
    var ms = (g.members || []).map(function (x) {
      if (x.mid) return x;
      var id = rosterMid(x, uniq), n = cleanName(x.name);
      if (!id && placement) {
        var labels = (placement[groupLeader(g, uniq)] || placement[cleanName(g.name)] || []).filter(function (l) { return l.replace(/\d{2}$/, '') === n && l !== n; });
        if (labels.length === 1) id = uniq[labels[0]] || '';
      }
      if (!id) return x;
      changed = true;
      var y = {}; Object.keys(x).forEach(function (k) { y[k] = x[k]; }); y.mid = id;
      return y;
    });
    if (changed) out.push({ id: g.id, members: ms });
  });
  return out;
}
function linkGroupMembers_(p, token, groups, members, year) {
  var ss = SpreadsheetApp.getActive(), yy = String(year).slice(2), placement = null;
  ss.getSheets().forEach(function (sh) { if (!placement && new RegExp('^' + yy + '년\\s*목장배치').test(sh.getName())) placement = placementLabels(sh.getDataRange().getValues()); });
  var plan = planGroupLinks(groups, members, year, placement);
  if (!plan.length) return 0;
  var base = 'projects/' + p.FIREBASE_PROJECT_ID + '/databases/(default)/documents/';
  var writes = plan.map(function (g) { return { update: { name: base + 'groups/' + g.id, fields: toFields_({ members: g.members }) }, updateMask: { fieldPaths: ['members'] }, currentDocument: { exists: true } }; });
  var res = UrlFetchApp.fetch(docsUrl_(p).replace(/\/documents$/, '/documents:commit'), {
    method: 'post', contentType: 'application/json', headers: token.headers, muteHttpExceptions: true, payload: JSON.stringify({ writes: writes }) });
  if (res.getResponseCode() !== 200) throw new Error('목장 명단 연결 실패 (코드 ' + res.getResponseCode() + ')');
  return plan.length;
}

/* ---------- '군청년&결혼' 탭: 목원 정보의 군입대·제대·결혼 날짜를 월별로 ----------
 * 직접 적어 둔 A~F열은 그대로 두고, H열부터 '앱 기록'을 월별로 다시 그려요. */
var MIL_SHEET = '군청년&결혼', MIL_COL = 8;   // H열
function buildMilRows(members, notes, groups, y) {
  var asg = yearAssignMap(members, groups, y), dups = dupNameSet(members), byId = {}, ev = [];
  members.forEach(function (m) { byId[m.id] = m; });
  Object.keys(notes || {}).forEach(function (id) {
    var m = byId[id], n = notes[id];
    if (!m || (m.status || 'active') === 'left' || !n) return;
    [['enlist', '군입대'], ['discharge', '제대'], ['married', '결혼']].forEach(function (k) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(n[k[0]] || '')) ev.push({ d: n[k[0]], kind: k[1], name: nameLabel(m, dups), g: asg[m.id] || '미배정' });
    });
  });
  ev.sort(function (a, b) { return a.d < b.d ? -1 : a.d > b.d ? 1 : String(a.name).localeCompare(String(b.name), 'ko'); });
  var rows = [], last = '';
  ev.forEach(function (e) {
    var ym = e.d.slice(0, 4) + '년 ' + Number(e.d.slice(5, 7)) + '월';
    if (ym !== last) { rows.push([ym, '', '', '', '']); last = ym; }
    rows.push(['', e.d, e.kind, e.name, e.g]);
  });
  return rows;
}
function writeMilSheet_(members, notes, groups, y) {
  var ss = SpreadsheetApp.getActive(), sh = ss.getSheetByName(MIL_SHEET);
  if (!sh) return null;   // 탭이 있을 때만 채워요
  var rows = buildMilRows(members, notes, groups, y), w = 5;
  if (sh.getMaxColumns() < MIL_COL + w - 1) sh.insertColumnsAfter(sh.getMaxColumns(), MIL_COL + w - 1 - sh.getMaxColumns());
  var n = Math.max(sh.getLastRow(), rows.length + 2);
  sh.getRange(1, MIL_COL, n, w).clearContent().clearFormat();
  var v = [['앱 기록 · 월별 (목원 정보에 저장한 날짜)', '', '', '', ''], ['월', '날짜', '구분', '이름', y + ' 목장']].concat(rows.length ? rows : [['아직 저장한 날짜가 없어요', '', '', '', '']]);
  sh.getRange(1, MIL_COL, v.length, w).setNumberFormat('@').setValues(v);
  sh.getRange(1, MIL_COL).setFontWeight('bold');
  sh.getRange(2, MIL_COL, 1, w).setFontWeight('bold').setBackground('#1f5c3f').setFontColor('#ffffff');
  v.forEach(function (r, i) { if (i >= 2 && r[0]) sh.getRange(i + 1, MIL_COL, 1, w).setFontWeight('bold').setBackground('#cfe6d6'); });
  return sh;
}

/* ---------- 새가족 탭 ---------- */
var NEWCOMER_SHEET = '새가족';
var NC_HEAD = ['등록한 날', '처음 온 날', '이름', '생년월일', '전화번호', '주소', '메모', '상태', '출석 횟수'];

// 앱에서 등록한 새가족(isNew) 목록, 최근 등록부터 (순수 계산: 테스트 대상)
// 출석 횟수 = 새가족팀 체크 또는 목자 체크(O·△)로 출석한 주일 수
function buildNewcomerRows(members, contacts, records, welcomes) {
  var came = {};
  var mark = function (id, d) { (came[id] = came[id] || {})[d] = true; };
  welcomes.forEach(function (w) { Object.keys(w.checked || {}).forEach(function (id) { mark(id, w.date); }); });
  records.forEach(function (r) {
    [].concat(r.present || [], r.worship || []).forEach(function (n) { var id = (r.ids || {})[n]; if (id) mark(id, r.date); });
  });
  var st = STATUS_KO, dups = dupNameSet(members);
  return members.filter(function (m) { return m.isNew; })
    .sort(function (a, b) { return String(b.registeredAt || '').localeCompare(String(a.registeredAt || '')) || String(a.name).localeCompare(String(b.name)); })
    .map(function (m) {
      var c = contacts[m.id] || {};
      return [m.registeredAt || '', m.firstVisit || '', nameLabel(m, dups), c.birth || '', c.phone || '', c.address || '', c.memo || '',
        st[m.status || 'active'] || '', Object.keys(came[m.id] || {}).length];
    });
}
function writeNewcomerSheet_(rows) {
  var ss = SpreadsheetApp.getActive();
  var sh = ss.getSheetByName(NEWCOMER_SHEET) || ss.insertSheet(NEWCOMER_SHEET);
  sh.clear(); sh.setFrozenRows(0);
  var v = [['청년부 새가족', ''], NC_HEAD].concat(rows.length ? rows : [['아직 앱에서 등록한 새가족이 없어요']]);
  var w = NC_HEAD.length;
  v = v.map(function (r) { var x = r.slice(); while (x.length < w) x.push(''); return x; });
  if (sh.getMaxColumns() < w) sh.insertColumnsAfter(sh.getMaxColumns(), w - sh.getMaxColumns());
  sh.getRange(1, 1, v.length, w).setNumberFormat('@').setValues(v);   // 전화번호 앞 0, 날짜가 바뀌지 않게 글자로
  sh.getRange(1, 1).setFontWeight('bold').setFontSize(14);
  sh.getRange(1, 2).setValue('업데이트 ' + Utilities.formatDate(new Date(), 'Asia/Seoul', 'M/d HH:mm')).setFontColor('#5b6b62');
  sh.getRange(2, 1, 1, w).setFontWeight('bold').setBackground('#1f5c3f').setFontColor('#ffffff');
  sh.setFrozenRows(2);
  sh.setColumnWidths(1, 2, 95); sh.setColumnWidth(3, 80); sh.setColumnWidth(4, 95); sh.setColumnWidth(5, 120);
  sh.setColumnWidth(6, 220); sh.setColumnWidth(7, 220);
  return sh;
}

/* ---------- 알림: 메일 + 휴대폰 푸시(ntfy) ----------
 * 메일: 스크립트 주인 Gmail로 보내요(하루 100통까지 무료).
 * 휴대폰 푸시: 무료 앱 ntfy(아이폰·안드로이드)에서 비밀 채널 이름을 '구독'한 사람에게 바로 알림이 떠요.
 *   채널 이름을 아는 사람은 누구나 받을 수 있으니, 길고 추측하기 어려운 이름을 쓰고 푸시에는 전화번호·주소를 넣지 않아요.
 */
function splitList_(v) { return String(v || '').split(',').map(function (x) { return x.trim(); }).filter(Boolean); }
function sendAlert_(emails, topic, title, body, waitList) {
  var ok = 0, errs = [];
  if (emails.length) {
    try { MailApp.sendEmail({ to: emails.join(','), subject: title, body: body }); ok++; } catch (e) { errs.push('메일: ' + e); }
  }
  if (topic) {
    // 구글 서버는 여럿이 함께 써서 ntfy가 '너무 많음(429)'으로 막을 때가 있어요.
    // 그래서 ① 잠깐씩 쉬며 4번까지 보내 보고 ② 그래도 막히면 ntfy의 '메일로 푸시 보내기'(ntfy-채널@ntfy.sh)로 보내요.
    var token = String(PropertiesService.getScriptProperties().getProperty('NTFY_TOKEN') || '').trim();
    var opt = { method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      payload: JSON.stringify({ topic: topic, title: title, message: body.slice(0, 1000), tags: ['church'] }) };
    if (token) opt.headers = { Authorization: 'Bearer ' + token };
    var code = 0, waits = waitList || [0, 4000, 8000, 15000];
    for (var i = 0; i < waits.length && code !== 200; i++) {
      if (waits[i]) Utilities.sleep(waits[i]);
      try { code = UrlFetchApp.fetch('https://ntfy.sh', opt).getResponseCode(); } catch (e) { code = -1; }
      if (code !== 429 && code !== -1 && code !== 200) break;
    }
    if (code === 200) ok++;
    else {
      try { MailApp.sendEmail({ to: 'ntfy-' + topic + '@ntfy.sh', subject: title, body: body.slice(0, 1000) }); ok++; }
      catch (e) { errs.push('푸시: 코드 ' + code + ', 메일로 보내기도 실패: ' + e); }
    }
  }
  if (errs.length) console.error('알림 일부 실패: ' + errs.join(' / '));
  return { sent: ok, failed: errs.length > 0 && ok === 0 };
}

/* 1) 새가족 등록 → 회계팀 (헌금봉투)
 * 앱의 새가족팀 화면이 등록 순간 새가족팀 휴대폰에서 바로 ntfy로 보내요(구글 서버에서 보내면 막힐 때가 있어서).
 * 여기서는 받을 채널 이름(스크립트 속성 NEWCOMER_PUSH)을 Firebase config/notify 에 넣어 두기만 해요.
 */
// 회계팀 채널 이름을 Firebase config/notify 에 넣어 둬요 (앱의 새가족팀 화면이 읽어서 바로 보냄)
function syncNotifyConfig_(p, auth) {
  var topic = String(p.NEWCOMER_PUSH || '').trim();
  var url = docsUrl_(p) + '/config/notify';
  UrlFetchApp.fetch(url, { method: 'patch', contentType: 'application/json', headers: auth.headers, muteHttpExceptions: true,
    payload: JSON.stringify({ fields: { newcomerTopic: { stringValue: topic } } }) });
}
/* 2) 주일 15:30 무렵 출석 미제출 → 목자들
 * 'turnOnSundayReminder'가 매주 일요일 15시 30분 무렵(구글 사정으로 ±15분) 실행되게 예약해요.
 */
function unsubmittedGroups(groups, records, date) {
  var y = Number(date.slice(0, 4)), done = {};
  records.forEach(function (r) { if (r.date === date) done[r.gid] = true; });
  return groups.filter(function (g) { return groupYear(g) === y && !done[g.id]; })
    .sort(function (a, b) { return (a.order == null ? 99 : a.order) - (b.order == null ? 99 : b.order); });
}
function remindUnsubmitted() {
  var today = Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd');
  if (Utilities.formatDate(new Date(), 'Asia/Seoul', 'u') !== '7') return 'not-sunday';   // u: 1=월 … 7=일
  var p = props_(), auth = auth_(p);
  var groups = listDocs_(p, auth, 'groups'), records = listDocs_(p, auth, 'attendance');
  var byName = mokjaTopicByName_(mokjaTopics_(false));
  // 불일치는 15:30에 한 번, 17:30(remindMismatch)에 한 번 더 확인해요. 실패해도 미제출 알림은 보내요
  try { alertMismatch_(p, auth, groups, records, today, byName); } catch (e) { console.error('불일치 알림 실패: ' + e); }
  var miss = unsubmittedGroups(groups, records, today);
  if (!miss.length) return 'all-done';
  // ① 안 낸 목장마다, '알림 채널' 탭에서 그 목장 이름이 적힌 번호의 채널로만 보내요
  var noLink = [];
  miss.forEach(function (g) {
    var topic = byName[normName_(g.name)];
    if (!topic) { noLink.push(g.name); return; }
    sendAlert_([], topic, '[청년부] ' + g.name + ' 출석 미제출',
      '출석체크 후 제출버튼까지 눌러주세요!\n\n' + today.slice(5).replace('-', '/') + ' 주일 ' + g.name + '\n' + APP_CHECK_URL,
      [0, 2000, 5000]);   // 목장이 많아도 6분 안에 끝나게 짧게 다시 시도
  });
  // ② 관리자에게는 전체 요약 (채널이 연결 안 된 목장도 알려 줘요)
  var names = miss.map(function (g) { return g.name + (g.leader ? '(' + g.leader + ')' : '') + (noLink.indexOf(g.name) >= 0 ? ' [알림 채널 없음]' : ''); });
  sendAlert_(splitList_(p.REMIND_EMAILS), String(p.REMIND_PUSH || '').trim(),
    '[청년부] 출석체크 미제출 ' + miss.length + '개 목장',
    '출석체크 후 제출버튼까지 눌러주세요!\n\n아직 안 낸 목장: ' + names.join(', ') + '\n' + APP_CHECK_URL);
  return 'sent ' + miss.length;
}
/* 3) 주일 15:30 무렵(미제출 알림과 함께) + 17:30 무렵 한 번 더: 목자 체크 ↔ 새가족팀 체크 불일치 (앱 '대조'와 같은 계산: report 파일의 reconcile)
 *   새가족팀이 그날 한 명이라도 체크했을 때만 따져요. 양쪽(목자 쪽 누락·새가족팀 쪽 누락) 모두 알려요.
 *   - 불일치가 있는 목장마다 → 그 목장 번호 채널: "000목장 (이름) 출석체크 확인 후 다시 반영해주세요."
 *   - 새가족팀 채널 → 같은 문장을 목장마다 한 줄씩
 */
function groupLabel_(name) { name = String(name || '').trim(); return /목장$/.test(name) ? name : name + '목장'; }
function remindMismatch() {
  var today = Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd');
  if (Utilities.formatDate(new Date(), 'Asia/Seoul', 'u') !== '7') return 'not-sunday';
  var p = props_(), auth = auth_(p);
  var groups = listDocs_(p, auth, 'groups'), records = listDocs_(p, auth, 'attendance'), byName = mokjaTopicByName_(mokjaTopics_(false));
  try { alertAbsent4_(p, auth, groups, records, today, byName); } catch (e) { console.error('4주 연속 결석 알림 실패: ' + e); }   // 실패해도 불일치 알림은 보내요
  return alertMismatch_(p, auth, groups, records, today, byName);
}
/* 5) 4주 연속 결석: 주일 17:30에 이번 주 처음 4주가 된 사람을 그 목장 목자 채널로 (목원 정보 '메모'란에 사유를 적어 달라고) */
function alertAbsent4_(p, auth, groups, records, today, byName) {
  var notes = {};
  listDocs_(p, auth, 'notes').forEach(function (n) { notes[n.id] = n; });
  var list = absentStreak(groups, records, listDocs_(p, auth, 'welcome'), listDocs_(p, auth, 'members'), today, 4, notes);
  var byG = {}, order = [];
  list.forEach(function (x) { if (!byG[x.group]) { byG[x.group] = []; order.push(x.group); } byG[x.group].push(x.name); });
  order.forEach(function (gname) {
    var topic = byName[normName_(gname)];
    if (!topic) return;
    sendAlert_([], topic, '[청년부] ' + gLabel_(gname) + ' 4주 연속 결석 ' + byG[gname].length + '명',
      '아래 양식대로 장기결석 사유를 ‘메모’란에 적어주세요.\n' + byG[gname].map(function (n) { return n + ' 장기결석 사유: ~~~~~~'; }).join('\n')
      + '\n\n(앱 출석체크 → 목원 정보에서 이름을 누르면 메모란이 있어요)\n' + APP_CHECK_URL, [0, 2000, 5000]);
  });
  return list.length;
}
function alertMismatch_(p, auth, groups, records, today, byName) {
  var y = Number(today.slice(0, 4));
  var w = listDocs_(p, auth, 'welcome').filter(function (x) { return x.id === today || x.date === today; })[0];
  var checkedMap = (w && w.checked) || {};
  if (!Object.keys(checkedMap).length) return 'no-checks';
  var gs = groups.filter(function (g) { return groupYear(g) === y; })
    .sort(function (a, b) { return (a.order == null ? 99 : a.order) - (b.order == null ? 99 : b.order); });
  var attMap = {};
  records.forEach(function (r) { if (r.date === today) attMap[r.gid] = r; });
  var R = reconcile(gs, attMap, checkedMap, listDocs_(p, auth, 'members'));
  var all = R.shepMiss.concat(R.nfMiss);
  if (!all.length) return 'match';
  var byG = {}, order = [];
  all.forEach(function (x) {
    if (!byG[x.g.id]) { byG[x.g.id] = { g: x.g, n: [] }; order.push(x.g); }
    if (byG[x.g.id].n.indexOf(x.name) < 0) byG[x.g.id].n.push(x.name);
  });
  order.sort(function (a, b) { return (a.order == null ? 99 : a.order) - (b.order == null ? 99 : b.order); });
  var lines = order.map(function (g) { return groupLabel_(g.name) + ' (' + byG[g.id].n.join(', ') + ') 출석체크 확인 후 다시 반영해주세요.'; });
  order.forEach(function (g, i) {
    var topic = byName[normName_(g.name)];
    if (topic) sendAlert_([], topic, '[청년부] 출석체크 확인 요청', lines[i] + '\n' + APP_CHECK_URL, [0, 2000, 5000]);
  });
  var nf = nfTopic_(false);
  if (nf) sendAlert_([], nf, '[청년부] 출석체크 확인 요청 ' + order.length + '개 목장', lines.join('\n') + '\nhttps://jueunjeong0410-jpg.github.io/attendance/#welcome', [0, 2000, 5000]);
  return 'mismatch ' + all.length;
}
function turnOnSundayReminder() {
  ScriptApp.getProjectTriggers()
    .filter(function (t) { var f = t.getHandlerFunction(); return f === 'remindUnsubmitted' || f === 'remindMismatch' || f === 'remindBirthdays'; })
    .forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('remindUnsubmitted').timeBased().onWeekDay(ScriptApp.WeekDay.SUNDAY).atHour(15).nearMinute(30)
    .inTimezone('Asia/Seoul').create();
  ScriptApp.newTrigger('remindMismatch').timeBased().onWeekDay(ScriptApp.WeekDay.SUNDAY).atHour(17).nearMinute(30)
    .inTimezone('Asia/Seoul').create();
  // 생일자: 매일 저녁 7시에 확인해서, 그날이 그 달 마지막 날이면 다음 달 생일자를 보내요
  ScriptApp.newTrigger('remindBirthdays').timeBased().everyDays(1).atHour(19).inTimezone('Asia/Seoul').create();
  try { SpreadsheetApp.getActive().toast('매주 일요일 15:30 미제출·불일치, 17:30 불일치(한 번 더), 매월 말일 저녁 다음 달 생일자 알림이 켜졌어요.', '출석'); } catch (e) {}
}
/* 4) 월말 생일자: 그 달 마지막 날 저녁에 다음 달 생일자(재적만)를
 *   - 각 목장 번호 채널로 그 목장 생일자만, 새가족팀 채널로 전체(케이크 필요한 목장 수)
 *   생일은 연락처의 생년월일이라 스크립트 주인 로그인으로만 읽어요. 다음 달이 새해면 새해 목장이 있으면 새해 목장으로.
 */
function nextDay_(ymd) { var d = new Date(ymd + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); }
// 다음 달 생일자를 목장별로 (순수 계산: 테스트 대상) → [{g:'가목장' 또는 '', list:[{day, name}]}]
function birthdayGroups(members, contacts, groups, month, year) {
  var hasYear = groups.some(function (g) { return groupYear(g) === year; });
  var asg = yearAssignMap(members, groups, hasYear ? year : year - 1), dups = dupNameSet(members), out = {}, order = {};
  groups.filter(function (g) { return groupYear(g) === (hasYear ? year : year - 1); }).forEach(function (g) { order[g.name] = g.order == null ? 99 : g.order; });
  members.forEach(function (m) {
    if ((m.status || 'active') !== 'active') return;
    var b = String((contacts[m.id] || {}).birth || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(b) || Number(b.slice(5, 7)) !== month) return;
    var g = String(asg[m.id] || '').replace(/\(목자\)$/, '');
    (out[g] = out[g] || []).push({ day: Number(b.slice(8, 10)), name: nameLabel(m, dups) });
  });
  return Object.keys(out).sort(function (a, b) { return (a === '' ? 1 : 0) - (b === '' ? 1 : 0) || (order[a] || 99) - (order[b] || 99) || a.localeCompare(b, 'ko'); })
    .map(function (g) { return { g: g, list: out[g].sort(function (x, y) { return x.day - y.day || x.name.localeCompare(y.name, 'ko'); }) }; });
}
function gLabel_(n) { return /목장$/.test(n) ? n : n + ' 목장'; }
function remindBirthdays(todayStr, onlyNf) {
  var today = typeof todayStr === 'string' ? todayStr : Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd');
  var tomorrow = nextDay_(today);
  if (!onlyNf && tomorrow.slice(8, 10) !== '01') return 'not-month-end';
  var ty = Number(today.slice(0, 4)), tm = Number(today.slice(5, 7));   // 다음 달 = 오늘이 속한 달의 다음 달
  var month = tm === 12 ? 1 : tm + 1, year = tm === 12 ? ty + 1 : ty;
  var p = props_(), auth = auth_(p);
  if (!auth.admin) return 'no-contacts';   // 생일(연락처)은 스크립트 주인 로그인으로만
  var contacts = {};
  listDocs_(p, auth, 'contacts').forEach(function (c) { contacts[c.id] = c; });
  var gs = birthdayGroups(listDocs_(p, auth, 'members'), contacts, listDocs_(p, auth, 'groups'), month, year);
  var total = gs.reduce(function (n, x) { return n + x.list.length; }, 0), cakes = gs.filter(function (x) { return x.g; }).length;
  var line = function (x) { return x.list.map(function (o) { return month + '/' + o.day + ' ' + o.name; }).join(', '); };
  if (!onlyNf) {
    var byName = mokjaTopicByName_(mokjaTopics_(false));
    gs.forEach(function (x) {
      var topic = x.g && byName[normName_(x.g)];
      if (!topic) return;
      sendAlert_([], topic, '[청년부] ' + month + '월 생일자 (' + gLabel_(x.g) + ')', month + '월 생일자예요: ' + line(x) + '\n케이크 준비 부탁드려요!', [0, 2000, 5000]);
    });
  }
  var nf = nfTopic_(false);
  if (nf) sendAlert_([], nf, '[청년부] ' + month + '월 생일자 ' + total + '명 · 케이크 ' + cakes + '곳' + (onlyNf ? ' (미리 보기)' : ''),
    gs.length ? gs.map(function (x) { return (x.g ? gLabel_(x.g) : '목장 미배정') + ': ' + line(x); }).join('\n') : month + '월 생일자가 없어요.', [0, 2000, 5000]);
  return 'sent ' + total;
}
// 메뉴: 다음 달 생일자를 새가족팀 채널로만 미리 보내 봐요 (목자에게는 안 가요)
function previewBirthdays() {
  var r = remindBirthdays(null, true);
  try { SpreadsheetApp.getActive().toast(r === 'no-contacts' ? '생일(연락처)을 읽을 수 없어요. 스크립트 주인 계정으로 눌러 주세요.' : '다음 달 생일자를 새가족팀 채널로 보냈어요.', '생일자'); } catch (e) {}
  return r;
}
// 설정한 곳으로 시험 알림을 하나씩 보내 봐요 (개인정보 없음)
function testAlerts() {
  var p = props_();
  var a = sendAlert_(splitList_(p.NEWCOMER_EMAILS), String(p.NEWCOMER_PUSH || '').trim(), '[청년부] 시험 알림 (회계팀)', '기쁜 소식! 새가족이 등록했습니다. 헌금봉투를 새로 만들어주세요!\n(시험 알림이에요)');
  var b = sendAlert_(splitList_(p.REMIND_EMAILS), String(p.REMIND_PUSH || '').trim(), '[청년부] 시험 알림 (목자)', '출석체크 후 제출버튼까지 눌러주세요!\n(시험 알림이에요)');
  var msg = '회계팀 ' + a.sent + '곳, 목자 ' + b.sent + '곳으로 보냈어요.' + (a.failed || b.failed ? ' (실패가 있어요. 실행 기록의 오류를 확인해 주세요)' : '');
  try { SpreadsheetApp.getActive().toast(msg, '알림'); } catch (e) {}
  return msg;
}

/* ---------- 알림 채널 (목장 1~15번 + 새가족팀) ----------
 * 번호마다 ntfy 채널을 하나씩 고정으로 만들어 두고(스크립트 속성 MOKJA_TOPICS), '알림 채널' 탭 B열에 목장 이름을 적으면
 * 그 목장이 출석을 안 냈을 때 그 번호 채널로만 알림이 가요. 해가 바뀌면 B열 이름만 바꾸면 되고, 목자는 같은 링크를 계속 써요.
 * 채널 이름을 아는 사람은 알림을 받을 수 있으니 이 탭은 함부로 공유하지 마세요(전화번호·주소는 알림에 안 들어가요).
 */
var MOKJA_SHEET = '알림 채널';
var OLD_MOKJA_SHEET = '목자 알림';   // 예전 탭 이름: 있으면 이름만 바꿔서 그대로 써요(B열 유지)
function alertSheet_() {
  var ss = SpreadsheetApp.getActive(), sh = ss.getSheetByName(MOKJA_SHEET), old = ss.getSheetByName(OLD_MOKJA_SHEET);
  if (!sh && old) { old.setName(MOKJA_SHEET); sh = old; }
  return sh;
}
// 새가족팀 채널 (불일치 요약을 받아요). create면 없을 때만 새로 만들어요
function nfTopic_(create) {
  var sp = PropertiesService.getScriptProperties(), t = String(sp.getProperty('NF_TOPIC') || '').trim();
  if (!t && create) { t = 'gangseo-nf-' + Utilities.getUuid().replace(/-/g, '').slice(0, 12); sp.setProperty('NF_TOPIC', t); }
  return t;
}
var MOKJA_COUNT = 15;
var APP_CHECK_URL = 'https://jueunjeong0410-jpg.github.io/attendance/#check';
function normName_(v) { return String(v || '').replace(/\s/g, ''); }
// 1~15번 채널 이름. create면 없는 번호만 새로 만들어 저장해요(이미 있는 번호는 절대 안 바꿈 → 목자 링크 유지)
function mokjaTopics_(create) {
  var sp = PropertiesService.getScriptProperties(), list = [];
  try { list = JSON.parse(sp.getProperty('MOKJA_TOPICS') || '[]'); } catch (e) { list = []; }
  var changed = false;
  for (var i = 0; i < MOKJA_COUNT; i++) {
    if (!list[i] && create) {
      list[i] = 'gangseo-mokja' + (i + 1) + '-' + Utilities.getUuid().replace(/-/g, '').slice(0, 12);
      changed = true;
    }
  }
  if (changed) sp.setProperty('MOKJA_TOPICS', JSON.stringify(list));
  return list;
}
// 탭 B열(목장 이름) → 그 번호의 채널. 같은 이름이 두 번 있으면 앞 번호
function mokjaTopicByName_(topics) {
  var map = {}, sh = alertSheet_();
  if (!sh) return map;
  sh.getRange(3, 1, MOKJA_COUNT, 2).getValues().forEach(function (r) {
    var n = Number(r[0]), key = normName_(r[1]);
    if (key && n >= 1 && n <= MOKJA_COUNT && topics[n - 1] && !map[key]) map[key] = topics[n - 1];
  });
  return map;
}
// '알림 채널' 탭 그리기. B열(직접 적은 목장 이름)은 지우지 않고, 처음 만들 때만 올해 목장으로 채워 둬요
function writeMokjaSheet_(topics, groups, year) {
  var ss = SpreadsheetApp.getActive(), sh = alertSheet_(), names = [];
  var yearGroups = groups.filter(function (g) { return groupYear(g) === year; })
    .sort(function (a, b) { return (a.order == null ? 99 : a.order) - (b.order == null ? 99 : b.order); });
  if (sh) names = sh.getRange(3, 2, MOKJA_COUNT, 1).getValues().map(function (r) { return String(r[0] == null ? '' : r[0]).trim(); });
  else {
    sh = ss.insertSheet(MOKJA_SHEET);
    names = yearGroups.slice(0, MOKJA_COUNT).map(function (g) { return g.name; });
  }
  var byName = {};
  yearGroups.forEach(function (g) { byName[normName_(g.name)] = g; });
  var used = {}, rows = [];
  for (var i = 0; i < MOKJA_COUNT; i++) {
    var nm = names[i] || '', g = byName[normName_(nm)], t = topics[i] || '';
    var st = !nm ? '' : !g ? '앱에 이 이름의 ' + year + '년 목장이 없어요' : used[normName_(nm)] ? '위 번호와 겹쳐요(앞 번호로만 가요)' : '연결됨' + (g.leader ? ' · 목자 ' + g.leader : '');
    if (g) used[normName_(nm)] = true;
    rows.push([i + 1, nm, st, t, t ? 'https://ntfy.sh/' + t : '채널 없음: 메뉴에서 만들어 주세요']);
  }
  var missing = yearGroups.filter(function (g) { return !used[normName_(g.name)]; }).map(function (g) { return g.name; });
  sh.clear();
  sh.getRange(1, 1, 1, 5).setValues([['B열에 목장 이름을 적으면, 그 목장이 주일 15:30까지 출석을 안 냈거나(15:30) 새가족팀 체크와 다를 때(15:30, 17:30 한 번 더) 그 번호 채널로만 알림이 가요. 목자에게는 자기 번호의 구독 링크(E열)를 보내 주세요.', '', '', '', '']]);
  sh.getRange(2, 1, 1, 5).setValues([['번호', '목장 이름 (직접 적기)', '앱 연결 확인', 'ntfy 채널 이름', '구독 링크 (목자에게 보내기)']]).setFontWeight('bold').setBackground('#e8f0fe');
  sh.getRange(3, 1, MOKJA_COUNT, 5).setValues(rows);
  var nf = nfTopic_(false);
  sh.getRange(3 + MOKJA_COUNT, 1, 1, 5).setValues([['새가족팀', '새가족팀', '목자 체크 ↔ 새가족팀 체크 불일치 요약', nf, nf ? 'https://ntfy.sh/' + nf : '채널 없음: 메뉴에서 만들어 주세요']]);
  sh.getRange(3 + MOKJA_COUNT, 1, 1, 5).setBackground('#fff4e5');
  sh.getRange(3 + MOKJA_COUNT + 2, 1, 1, 5).setValues([[missing.length ? '번호가 없는 ' + year + '년 목장: ' + missing.join(', ') : year + '년 목장이 모두 번호에 연결됐어요', '', '', '', '']]);
  sh.setFrozenRows(2);
  sh.setColumnWidths(1, 1, 50); sh.setColumnWidths(2, 1, 160); sh.setColumnWidths(3, 1, 220); sh.setColumnWidths(4, 1, 260); sh.setColumnWidths(5, 1, 360);
  return sh;
}
// 메뉴: 1~15번 채널을 만들고(이미 있으면 그대로) 탭을 그려요
function setupMokjaAlerts() {
  var topics = mokjaTopics_(true), p = props_(), auth = auth_(p);
  nfTopic_(true);
  var year = Number(Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy'));
  var sh = writeMokjaSheet_(topics, listDocs_(p, auth, 'groups'), year);
  try { SpreadsheetApp.getActive().setActiveSheet(sh); SpreadsheetApp.getActive().toast('목장 1~15번과 새가족팀 알림 채널이 준비됐어요. B열 목장 이름을 확인해 주세요.', '알림 채널'); } catch (e) {}
  return topics.length;
}
// 메뉴: 번호 하나에만 시험 알림
function testMokjaAlert() {
  var ui = SpreadsheetApp.getUi();
  var r = ui.prompt('알림 채널 시험', '어느 채널로 보낼까요? 목장 번호(1~' + MOKJA_COUNT + ') 또는 "새가족팀"', ui.ButtonSet.OK_CANCEL);
  if (r.getSelectedButton() !== ui.Button.OK) return;
  var v = String(r.getResponseText()).trim();
  ui.alert(/^새가족/.test(v) ? sendNfTest_() : sendMokjaTest_(Number(v)));
}
function sendNfTest_() {
  var topic = nfTopic_(false);
  if (!topic) return '새가족팀 채널이 아직 없어요. 메뉴에서 "알림 채널 만들기"를 먼저 눌러 주세요.';
  var r = sendAlert_([], topic, '[청년부] 시험 알림 (새가족팀)', '목자 체크와 새가족팀 체크가 다를 때 이 채널로 알려 드려요.\n(시험 알림이에요)', [0, 2000, 5000]);
  return r.sent ? '새가족팀 채널로 시험 알림을 보냈어요.' : '새가족팀 채널로 보내지 못했어요. 실행 기록의 오류를 확인해 주세요.';
}
function sendMokjaTest_(n) {
  if (!(n >= 1 && n <= MOKJA_COUNT) || Math.floor(n) !== n) return '1~' + MOKJA_COUNT + ' 사이 번호를 적어 주세요.';
  var topic = mokjaTopics_(false)[n - 1];
  if (!topic) return n + '번 채널이 아직 없어요. 메뉴에서 "알림 채널 만들기"를 먼저 눌러 주세요.';
  var r = sendAlert_([], topic, '[청년부] 시험 알림 (' + n + '번 목자)', '출석체크 후 제출버튼까지 눌러주세요!\n(시험 알림이에요)', [0, 2000, 5000]);
  return r.sent ? n + '번 채널로 시험 알림을 보냈어요.' : n + '번 채널로 보내지 못했어요. 실행 기록의 오류를 확인해 주세요.';
}

/* ---------- 출결버스 출석 가져오기 ----------
 * '출결버스 가져오기' 탭: A1에 연월(예: 2026-11), 그 아래에 출결버스 '출결조회' 표를 그대로 붙여 넣어요
 *   (번호 | 이름 | 출 | 결 | 1 | 2 | … | 31). '등(13:56)…'처럼 적힌 칸이 출석이에요.
 * 주일만 가져와서 그날 새가족팀 출석 체크에 더해요(이미 있는 체크는 그대로). 여러 번 해도 중복되지 않아요.
 * 사람 찾기: 번호 → '전체인원' 탭의 같은 번호 사람(동명이인도 정확히), 없으면 교인 명단에 하나뿐인 이름.
 */
var CHECKBUS_SHEET = '출결버스 가져오기';
function checkbusToWelcome(rows, ym, idByNo, uniq) {
  ym = ymText_(ym);
  if (!/^\d{4}-\d{2}$/.test(ym)) throw new Error("A1 칸에 연월을 '2026-11'처럼 적어 주세요.");
  var h = -1;
  rows.forEach(function (r, i) { if (h < 0 && String(r[0]).trim() === '번호') h = i; });
  if (h < 0) throw new Error("'번호'로 시작하는 머리글 줄을 찾지 못했어요.");
  var head = rows[h].map(function (x) { return String(x).trim(); });
  var nameCol = head.indexOf('이름'), dayCol = {};
  head.forEach(function (x, j) { if (/^\d{1,2}$/.test(x)) dayCol[Number(x)] = j; });
  var sundays = sundaysOfMonth_(ym), byDate = {}, unmatched = [];
  sundays.forEach(function (d) { byDate[d] = {}; });
  rows.slice(h + 1).forEach(function (r) {
    var name = String(r[nameCol] || '').trim(); if (!name) return;
    var id = idByNo[String(r[0]).trim()] || uniq[name];
    var came = sundays.filter(function (d) { var j = dayCol[Number(d.slice(8))]; return j != null && /^등/.test(String(r[j]).trim()); });
    if (!came.length) return;
    if (!id) { unmatched.push(name); return; }
    came.forEach(function (d) { byDate[d][id] = name; });
  });
  return { byDate: byDate, unmatched: unmatched };
}
// '전체인원' 탭: 번호 → 교인 id (가져오기와 같은 규칙 m_생년월일_이름)
function rosterIdsByNo(rv) {
  var head = (rv[0] || []).map(function (h) { return String(h).trim(); });
  var no = head.indexOf('번호'), nm = head.indexOf('이름'), bd = head.indexOf('생년월일'), out = {};
  if (no < 0 || nm < 0) return out;
  rv.slice(1).forEach(function (r, i) {
    var name = String(r[nm] || '').trim(); if (!name) return;
    out[String(r[no]).trim()] = memberId(name, bd < 0 ? '' : ymd_(r[bd]), i + 2);
  });
  return out;
}
function ymText_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, 'Asia/Seoul', 'yyyy-MM');
  var m = String(v || '').match(/(\d{4})\D+(\d{1,2})/);
  return m ? m[1] + '-' + ('0' + m[2]).slice(-2) : String(v || '');
}
function importCheckbus() {
  var p = props_(), auth = auth_(p);
  if (!auth.admin) throw new Error('출결버스 가져오기는 스크립트 주인의 구글 로그인으로만 할 수 있어요.');
  var ss = SpreadsheetApp.getActive(), sh = ss.getSheetByName(CHECKBUS_SHEET);
  if (!sh) throw new Error("'" + CHECKBUS_SHEET + "' 탭이 없어요.");
  var rows = sh.getDataRange().getValues();
  // 번호 → 교인 id ('전체인원' 탭의 번호 칸)
  var idByNo = {}, roster = ss.getSheetByName(ROSTER_SHEET);
  if (roster) idByNo = rosterIdsByNo(roster.getDataRange().getValues());
  var members = listDocs_(p, auth, 'members'), have = {};
  members.forEach(function (m) { have[m.id] = true; });
  Object.keys(idByNo).forEach(function (no) { if (!have[idByNo[no]]) delete idByNo[no]; });
  var res = checkbusToWelcome(rows, rows[0][0], idByNo, uniqueNames(members));
  var dups = dupNameSet(members), labelById = {};
  members.forEach(function (m) { labelById[m.id] = nameLabel(m, dups); });   // 동명이인은 '나동명05'로 저장
  var existing = {};
  listDocs_(p, auth, 'welcome').forEach(function (w) { existing[w.id] = w; });
  var base = 'projects/' + p.FIREBASE_PROJECT_ID + '/databases/(default)/documents/', writes = [], total = 0, now = new Date().toISOString();
  Object.keys(res.byDate).forEach(function (d) {
    var ids = Object.keys(res.byDate[d]); if (!ids.length) return;
    var checked = (existing[d] && existing[d].checked) || {}, added = 0;
    ids.forEach(function (id) { if (!checked[id]) { checked[id] = { name: labelById[id] || res.byDate[d][id], at: '출결버스' }; added++; } });
    total += added;
    var cf = {};
    Object.keys(checked).forEach(function (id) { cf[id] = { mapValue: { fields: toFields_({ name: checked[id].name || '', at: checked[id].at || '' }) } }; });
    writes.push({ update: { name: base + 'welcome/' + d, fields: { date: { stringValue: d }, checked: { mapValue: { fields: cf } }, updatedAt: { stringValue: now } } } });
  });
  if (writes.length) {
    var r = UrlFetchApp.fetch(docsUrl_(p).replace(/\/documents$/, '/documents:commit'), {
      method: 'post', contentType: 'application/json', headers: auth.headers, muteHttpExceptions: true, payload: JSON.stringify({ writes: writes }) });
    if (r.getResponseCode() !== 200) throw new Error('저장 실패 (코드 ' + r.getResponseCode() + ')');
  }
  var msg = '주일 ' + writes.length + '번, 출석 ' + total + '건을 새로 넣었어요.' + (res.unmatched.length ? ' 명단에서 못 찾은 사람: ' + res.unmatched.join(', ') : '');
  try { ss.toast(msg, '출결버스'); } catch (e) {}
  updateAttendanceSheet();
  return msg;
}
