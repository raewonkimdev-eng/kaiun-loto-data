// 빠진 회차를 찾아 '무엇을 하면 되는지'까지 적어 준다. (.github/workflows/update-loto.yml 이 실행)
//   node scripts/check-missing.js
// 두 가지를 본다
//   1) 건너뜀: 원본(tank1159jhs/jp-lottery-api)에 더 뒤 회차는 있는데 바로 다음 회차가 없다 → 기다려도 안 들어온다. 바로 알림
//   2) 지연  : 추첨 다음 날 18:00(일본 시간)이 지났는데 아직 번호가 없다 (build.js 의 expectedLatest)
// 결과
//   빠진 회차 있음 → .missing-issue.md 에 안내문을 쓰고, GITHUB_OUTPUT 에 missing=true · title=... 을 남긴다
//   없음           → missing=false
// 실패(exit 1)로 만들지는 않는다. 실패 처리와 이슈 만들기는 워크플로가 한다.
'use strict';
const fs = require('fs'), path = require('path');
const { GAMES, parse, expectedLatest, isDrawDay } = require('./build.js');
const ROOT = path.join(__dirname, '..'), DAY = 86400e3;
const REPO = process.env.GITHUB_REPOSITORY || 'raewonkimdev-eng/kaiun-loto-data';
const OFFICIAL = {
  loto6: 'https://www.mizuhobank.co.jp/takarakuji/check/loto/loto6/index.html',
  loto7: 'https://www.mizuhobank.co.jp/takarakuji/check/loto/loto7/index.html',
};
const EXAMPLE = { loto6: '3 13 14 23 30 35,31', loto7: '3 9 12 21 25 30 35,18 24' };

// 마지막 회차 다음 추첨일 (연말연시 12/31~1/3 은 추첨 없음)
function nextDrawDate(g, date) {
  for (let t = Date.parse(date + 'T00:00:00Z') + DAY, i = 0; i < 30; t += DAY, i++) if (isDrawDay(g, t)) return new Date(t).toISOString().slice(0, 10);
  return '';
}

function findMissing(status, now = Date.now()) {
  const out = [];
  for (const g of Object.keys(GAMES)) {
    const r = parse(g);
    if (r.errors.length || !r.rows.length) continue;   // 형식 오류는 build.js 가 따로 알린다
    const last = r.rows[r.rows.length - 1];
    const late = expectedLatest(g, last, now).map(x => ({ ...x, game: g, why: 'late' }));
    const s = status[g];
    const skipped = s && s.ok && s.upstreamMax > last.round;   // 원본이 다음 회차를 건너뜀
    if (skipped && !late.some(x => x.round === last.round + 1)) late.unshift({ game: g, round: last.round + 1, date: nextDrawDate(g, last.date) });
    if (skipped && late.length) late[0].why = 'skipped';
    out.push(...late);
  }
  return out;
}

function issueBody(missing) {
  const L = [];
  L.push('당첨번호 자동 입력이 아래 회차에서 멈췄습니다. **한 줄만 직접 넣으면** 그다음 회차부터는 다시 자동으로 들어옵니다.', '');
  for (const g of Object.keys(GAMES)) {
    const m = missing.filter(x => x.game === g);
    if (!m.length) continue;
    const G = GAMES[g], first = m[0];
    L.push(`## ${G.name}`, '');
    for (const x of m) L.push(`- **第${x.round}回** (${x.date} 추첨) — ${x.why === 'skipped' ? '원본 저장소가 이 회차를 **건너뛰었습니다**. 기다려도 들어오지 않습니다.' : '원본 저장소에 아직 올라오지 않았습니다 (지연).'}`);
    L.push('', '**고치는 방법 (1분)**', '',
      `1. 공식 발표에서 번호 확인: ${OFFICIAL[g]}`,
      `2. 이 링크로 파일 열기: https://github.com/${REPO}/edit/main/input/${g}.csv`,
      '3. 맨 아래에 한 줄 추가 (회차,날짜,본숫자는 띄어쓰기로,보너스)', '',
      '   ```', `   ${first.round},${first.date},${EXAMPLE[g].split(',')[0].replace(/\d+/g, '?')},${EXAMPLE[g].split(',')[1].replace(/\d+/g, '?')}`, '   ```',
      `   예: \`${g === 'loto6' ? '2160,2026-12-03' : '706,2026-12-04'},${EXAMPLE[g]}\``,
      '4. 오른쪽 위 **Commit changes** 저장 → 검사·반영이 자동으로 되고, 이 안내 글은 저절로 닫힙니다.', '');
    if (m.some(x => x.why !== 'skipped')) L.push('> 지연인 경우 하루쯤 기다리면 저절로 채워질 수도 있습니다. 급하지 않으면 다음 자동 실행(화·금·토)을 기다려도 됩니다.', '');
  }
  L.push('---', '번호 개수·범위·중복이 틀리면 저장해도 반영되지 않고 Actions 에 이유가 표시됩니다. 그동안에도 앱은 정상이며 최신 회차만 늦게 보입니다.');
  return L.join('\n') + '\n';
}

function main() {
  let status = {};
  try { status = JSON.parse(fs.readFileSync(path.join(ROOT, '.upstream-status.json'), 'utf8')); } catch (_) {}
  const now = process.env.CHECK_NOW ? Date.parse(process.env.CHECK_NOW) : Date.now();   // CHECK_NOW: 시험용
  const missing = findMissing(status, now);
  const out = [];
  if (!missing.length) { console.log('✔ 빠진 회차 없음'); out.push('missing=false'); }
  else {
    missing.forEach(x => console.log(`✖ ${GAMES[x.game].name} 第${x.round}回 (${x.date}) ${x.why === 'skipped' ? '원본이 건너뜀 → 직접 입력 필요' : '아직 입력되지 않음 (원본 지연)'}`));
    fs.writeFileSync(path.join(ROOT, '.missing-issue.md'), issueBody(missing));
    const title = '당첨번호 직접 입력 필요: ' + missing.map(x => `${GAMES[x.game].name} 第${x.round}回`).join(', ');
    out.push('missing=true', 'title=' + title, 'skipped=' + missing.some(x => x.why === 'skipped'));
  }
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, out.join('\n') + '\n');
  else console.log(out.join('\n'));
}
if (require.main === module) main();
module.exports = { findMissing, issueBody };
