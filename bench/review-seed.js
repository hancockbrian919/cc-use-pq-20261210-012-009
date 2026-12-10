// 时段复查验收种子：在同一个东埂渠系（D01–D04）构造超过 50 条现场事件，
// 包含“前月发起、本月实修、复验退回一次、末次复验才放行”的跨月案卷，
// 以及“已登记第 1 复查月结论 → 补入新现场依据 → 渠段需要重核”的次序。
// 可被 bench/review.js 直接使用，也可单独运行：node bench/review-seed.js [账库路径]
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { openBook } from '../repair/storage.js';

const NOTE = '年终时段复查合成种子';

export function seedReviewBook(book) {
  let revision = 0;
  let sequence = 0;
  const write = raw => {
    sequence += 1;
    const requestId = 'seed-' + String(sequence).padStart(5, '0');
    const body = { revision, note: NOTE, ...raw };
    const receipt = book.write(requestId, body);
    revision = receipt.body.revision;
    return receipt.body;
  };
  const observe = (day, reach, actor, finding, reading, evidence, extra = {}) =>
    write({ action: 'observe', actor, level: 'daily', day, reach, finding, reading, evidence, ...extra });
  const T = 'T1';
  const A = 'A1';

  // 一、前 24 个现场日（第 0 复查月）东埂四渠段每日正常巡查：96 条现场事件。
  const names = { D01: '东埂主闸', D02: '北田斗渠', D03: '新圩引水口', D04: '南侧浅渠' };
  for (let day = 0; day <= 23; day += 1) {
    for (const reach of ['D01', 'D02', 'D03', 'D04']) {
      observe(day, reach, A, 'clear', 18 + (day % 5),
        '第' + day + '日' + names[reach] + '水位正常，巡渠无异常');
    }
  }

  // 二、第 24 日（仍在第 0 复查月）上游主闸起堵，案卷 C0001 前月发起。
  observe(24, 'D01', A, 'gate', 0, '东埂主闸闸杆卡死，上游来水被堵，闸前积水');
  observe(25, 'D02', A, 'restricted', 0, '北田斗渠断水，斗口见底，下游田块待灌');
  observe(26, 'D03', A, 'restricted', 0, '新圩引水口无水，无法引水');
  observe(27, 'D04', A, 'restricted', 0, '南侧浅渠水位降至渠底');
  observe(28, 'D01', A, 'gate', 0, '复看主闸，闸杆仍无法抬升，需派工检修');

  // 三、第 1 复查月（第 30–59 日）派工、本月两次实修与一次退回。
  write({ action: 'assign', actor: T, id: 'C0001', person: A, deadline: 46, day: 31,
    note: '镇岗月排派本村维修岗检修主闸' });
  write({ action: 'repair', actor: A, id: 'C0001', day: 38, reading: 14,
    evidence: '更换闸杆并清理闸槽，首次启闭仍有卡涩' });
  write({ action: 'verify', actor: T, id: 'C0001', day: 41, pass: false, reading: 4,
    evidence: '复验退回：闸门到位后仍卡涩，下游未放行' });
  write({ action: 'repair', actor: A, id: 'C0001', day: 44, reading: 20,
    evidence: '重新校准闸轴并润滑，连续启闭两次正常' });
  // 只有这一次通过复验是实际放行恢复时点：第 47 日。
  write({ action: 'verify', actor: T, id: 'C0001', day: 47, pass: true, reading: 22,
    evidence: '复验通过：主闸实际放行，北田斗渠连续出水' });

  // 四、放行后下游恢复巡查。
  observe(48, 'D02', A, 'clear', 21, '北田斗渠复水，实测水深二十厘米');
  observe(49, 'D03', A, 'clear', 16, '新圩引水口恢复引水，水位十六厘米');
  observe(49, 'D04', A, 'clear', 15, '南侧浅渠恢复过流');
  observe(49, 'D01', A, 'clear', 24, '东埂主闸启闭正常，闸前水深二十四厘米');

  // 五、镇岗对第 1 复查月 D02 渠段登记首次时段结论（已核时段）。
  write({ action: 'review', actor: T, month: 1, reach: 'D02', grade: 'verified', day: 50,
    evidence: '按 C0001 末次通过复验第 47 日为放行依据：第 24 日起堵，历时 23 日；第 41 日退回不计恢复',
    note: '年终时段核查首登，采纳末次复验原据' });

  // 六、结论之后补入的现场依据：主闸再次卡滞形成 C0002，并波及 D02——已核时段需要重核。
  observe(52, 'D01', A, 'gate', 0, '补入依据：新换闸杆再次卡滞，主闸二次堵水（年终补报）');
  observe(53, 'D02', A, 'restricted', 2, '补报：北田斗渠因 C0002 再次受限，水深仅两厘米');
  observe(54, 'D03', A, 'restricted', 1, '新圩引水口再度断流');
  write({ action: 'assign', actor: T, id: 'C0002', person: A, deadline: 62, day: 55,
    note: '重核发现二次堵案，追加派工' });
  write({ action: 'repair', actor: A, id: 'C0002', day: 57, reading: 12,
    evidence: '二次实修：拆检闸轴轴承，待镇岗复验' });

  const state = book.current();
  const eastEvents = state.events.filter(event =>
    ['D01', 'D02', 'D03', 'D04'].includes(event.reach)).length;
  return { revision: state.revision, day: state.day, events: state.events.length, eastEvents,
    cases: Object.keys(state.cases), reviews: state.reviews.queue.map(item => ({
      key: item.key, order: item.order, status: item.status, reason: item.reason })) };
}

const invoked = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (invoked) {
  const file = resolve(process.env.CANAL_BOOK || process.argv[2] || 'var/review-seed.db');
  const book = openBook(file);
  try {
    console.log(JSON.stringify(seedReviewBook(book), null, 2));
  } finally {
    book.close();
  }
}
