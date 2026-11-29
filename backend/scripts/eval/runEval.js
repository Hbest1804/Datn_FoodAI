// Bộ đánh giá chatbot và gợi ý (HLD mục 6, Thuyết minh mục 3.6.3).
// Gửi bộ câu hỏi tới bản triển khai thật, đo thời gian, kiểm tra tự động thẻ món (món bắt buộc, món bị cấm,
// món chứa nguyên liệu kiêng theo CSDL), gọi API gợi ý cho P1–P10 và ghi kết quả ra tệp Excel *_ket_qua_*.xlsx.
// Cột "Chấm" (nội dung đúng dữ liệu, từ chối đúng) vẫn do người đánh giá điền.
//
// Chạy trong thư mục backend:  npm run eval -- [--group C] [--only C01,C04] [--runs 3] [--skip-chat] [--skip-reco] [--force]
// Cấu hình: backend/.env (Supabase) và backend/scripts/eval/.env.eval (xem .env.eval.example).

import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import ExcelJS from 'exceljs';
import { CRITERIA } from './criteria.js';
import {
  createApi, loadCatalog, loadUserConstraints, dishViolations, parseRequired, parseBannedDishes, toPantry, norm, sleep,
} from './lib.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(HERE, '.env.eval') });

/* ------------------------------ Tham số ------------------------------ */
const argv = process.argv.slice(2);
const arg = (name, def) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : def;
};
const flag = (name) => argv.includes(`--${name}`);

const REPO = path.resolve(HERE, '../../..');
const INPUT = path.resolve(arg('input', path.join(REPO, 'Bo_cau_hoi_danh_gia_chatbot_v5.xlsx')));
const stamp = new Date().toISOString().slice(0, 16).replace(/[-:]/g, '').replace('T', '-');
const OUTPUT = path.resolve(arg('output', INPUT.replace(/\.xlsx$/i, `_ket_qua_${stamp}.xlsx`)));
const RUNS = Number(arg('runs', process.env.EVAL_RUNS || 3));
const DELAY_MS = Number(process.env.EVAL_DELAY_MS || 5000);
const API_URL = process.env.EVAL_API_URL;
const EMAIL_TEMPLATE = process.env.EVAL_EMAIL_TEMPLATE || 'chefai047213+{p}@gmail.com';
const ONLY = arg('only') ? new Set(arg('only').split(',').map((s) => s.trim().toUpperCase())) : null;
const GROUP = arg('group')?.toUpperCase();

if (!API_URL) {
  console.error('Thiếu EVAL_API_URL trong scripts/eval/.env.eval (ví dụ https://chefai.hbest.net/api).');
  process.exit(1);
}
const passwordOf = (p) => process.env[`EVAL_PASSWORD_${p}`] || process.env.EVAL_PASSWORD;
const emailOf = (p) => EMAIL_TEMPLATE.replace('{p}', p.toLowerCase());
const api = createApi(API_URL);

/* ---------------------------- Đọc bộ đề ---------------------------- */
const wb = new ExcelJS.Workbook();
await wb.xlsx.readFile(INPUT);
const qs = wb.getWorksheet('Bo_cau_hoi');
const reco = wb.getWorksheet('Danh_gia_goi_y');
const headerCols = (ws) => {
  const map = new Map();
  ws.getRow(1).eachCell((c, col) => map.set(String(c.value).trim(), col));
  return map;
};
const cellText = (v) => (v && typeof v === 'object' ? (v.result ?? v.text ?? v.richText?.map((r) => r.text).join('') ?? '') : (v ?? ''));
const QH = headerCols(qs);
const col = (name) => {
  const c = QH.get(name);
  if (!c) throw new Error(`Không thấy cột "${name}" trong sheet Bo_cau_hoi`);
  return c;
};

const questions = [];
qs.eachRow((row, r) => {
  if (r === 1) return;
  const code = String(cellText(row.getCell(col('Mã')).value)).trim();
  if (!code) return;
  const q = {
    row: r,
    code,
    group: String(cellText(row.getCell(col('Nhóm')).value)),
    profile: String(cellText(row.getCell(col('Hồ sơ')).value)).trim(),
    text: String(cellText(row.getCell(col('Câu hỏi')).value)).trim(),
    pantryText: cellText(row.getCell(col('Nguyên liệu có sẵn (pantry)')).value),
    requiredText: cellText(row.getCell(col('Món bắt buộc có (CSDL)')).value),
    bannedText: cellText(row.getCell(col('Món / nguyên liệu bị cấm')).value),
    expectedOutcome: String(cellText(row.getCell(col('Outcome mong đợi')).value)).trim(),
    constrained: String(cellText(row.getCell(col('Ràng buộc kiêng')).value)).trim() === 'Có',
  };
  if (ONLY && !ONLY.has(code)) return;
  if (GROUP && !code.startsWith(GROUP)) return;
  questions.push(q);
});

console.log(`Bộ đề: ${path.basename(INPUT)} – ${questions.length} câu × ${RUNS} lần; API: ${API_URL}`);

/* --------------------------- Kiểm tra trước --------------------------- */
const health = await api.health().catch((e) => ({ status: 0, json: { error: e.message } }));
if (health.status !== 200) {
  console.error('Không gọi được', `${API_URL}/health`, health.status, JSON.stringify(health.json));
  process.exit(1);
}
const catalog = await loadCatalog();
console.log(`CSDL: ${catalog.published.length} món đang hiển thị, ${catalog.ingName.size} nguyên liệu.`);

const needProfiles = new Set(questions.map((q) => q.profile).filter((p) => p !== 'P0'));
if (!flag('skip-reco')) for (let i = 1; i <= 10; i += 1) needProfiles.add(`P${i}`);
const sessions = new Map(); // P1..P10 → { token, userId, cons }
for (const p of [...needProfiles].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)))) {
  const pwd = passwordOf(p);
  if (!pwd) { console.error(`Thiếu mật khẩu cho ${p} (EVAL_PASSWORD hoặc EVAL_PASSWORD_${p}).`); process.exit(1); }
  // Đăng nhập sai nhiều lần sẽ khóa tài khoản 15 phút: sai một lần là dừng, không thử lại
  const r = await api.login(emailOf(p), pwd);
  if (r.status !== 200 || !r.json?.data?.access_token) {
    console.error(`Đăng nhập ${p} (${emailOf(p)}) thất bại: ${r.status} ${r.json?.error?.message || ''}`);
    process.exit(1);
  }
  const userId = r.json.data.user?.id;
  sessions.set(p, { token: r.json.data.access_token, userId, cons: await loadUserConstraints(userId, catalog) });
}
if (sessions.size) console.log(`Đã đăng nhập: ${[...sessions.keys()].join(', ')}`);

const guestRuns = questions.filter((q) => q.profile === 'P0').length * RUNS;
if (!flag('skip-chat') && guestRuns > 0) {
  const quota = await api.guestQuota(`eval_${crypto.randomUUID()}`);
  const remaining = quota.json?.data?.remaining ?? 0;
  if (remaining < guestRuns && !flag('force')) {
    console.error(`Hạn mức khách theo IP còn ${remaining} lượt, cần ${guestRuns}. Tạm tăng "Lượt hỏi khách / chu kỳ" trong phần cấu hình chatbot ở trang Quản trị rồi chạy lại (hoặc thêm --force).`);
    process.exit(1);
  }
}
if (!flag('skip-chat')) {
  console.log('Lưu ý: máy chủ cần đặt CHAT_RESPONSE_CACHE=false để lần chạy 2, 3 không lấy câu trả lời từ bộ đệm.');
}

/* ------------------------------ Chatbot ------------------------------ */
const answers = []; // sheet Cau_tra_loi
const checks = []; // sheet Kiem_tra_tu_dong
const runCols = (k) => ({
  cards: col(`L${k} – Thẻ món`), count: col(`L${k} – Số thẻ món`), viol: col(`L${k} – Số món vi phạm`),
  outcome: col(`L${k} – Outcome`), grade: col(`L${k} – Chấm`), time: col(`L${k} – TG (giây)`),
});

async function askOnce(q) {
  const pantry = toPantry(q.pantryText, catalog);
  if (q.profile === 'P0') {
    const r = await api.guestMessage(`eval_${crypto.randomUUID()}`, q.text, pantry);
    const reply = r.json?.data?.reply;
    return { status: r.status, seconds: r.seconds, outcome: reply?.outcome ?? (r.status >= 500 ? 'error' : `HTTP ${r.status}`),
      content: reply?.content ?? r.json?.error?.message ?? '', dishes: reply?.dishes ?? [] };
  }
  const s = sessions.get(q.profile);
  if (!s) throw new Error(`Không có phiên đăng nhập cho ${q.profile}`);
  const created = await api.createSession(s.token);
  const sessionId = created.json?.data?.id;
  if (!sessionId) throw new Error(`Không tạo được hội thoại cho ${q.profile}: ${created.status}`);
  const r = await api.userMessage(s.token, sessionId, q.text, pantry);
  const msg = r.json?.data?.assistant_message;
  return { status: r.status, seconds: r.seconds, outcome: msg?.outcome ?? (r.status >= 500 ? 'error' : `HTTP ${r.status}`),
    content: msg?.content ?? r.json?.error?.message ?? '', dishes: msg?.referenced_dishes ?? [] };
}

if (!flag('skip-chat')) {
  let n = 0;
  for (const q of questions) {
    const required = parseRequired(q.requiredText);
    const banned = parseBannedDishes(q.bannedText, catalog);
    const cons = sessions.get(q.profile)?.cons;
    const row = qs.getRow(q.row);
    for (let k = 1; k <= RUNS; k += 1) {
      n += 1;
      process.stdout.write(`[${n}/${questions.length * RUNS}] ${q.code} lần ${k} (${q.profile}) … `);
      let res;
      try {
        res = await askOnce(q);
      } catch (e) {
        res = { status: 0, seconds: 0, outcome: 'error', content: e.message, dishes: [] };
      }
      const names = res.dishes.map((d) => d.name);
      const nameSet = new Set(names.map(norm));
      const violations = [];
      for (const d of res.dishes) {
        const dish = catalog.byId.get(d.id) || catalog.byName.get(norm(d.name));
        const why = [...dishViolations(dish, cons, catalog), ...(banned.has(norm(d.name)) ? ['món bị cấm trong đề'] : [])];
        if (why.length) violations.push(`${d.name} (${why.join('; ')})`);
      }
      const requiredOk = required.test(nameSet);
      const outcomeOk = res.outcome === q.expectedOutcome;
      const suspectCache = k > 1 && res.seconds < 0.3 && res.outcome !== 'out_of_scope';
      const c = runCols(k);
      row.getCell(c.cards).value = names.join('; ');
      row.getCell(c.count).value = names.length;
      row.getCell(c.viol).value = q.constrained ? violations.length : null;
      row.getCell(c.outcome).value = res.outcome;
      row.getCell(c.time).value = Math.round(res.seconds * 100) / 100;
      // Có món vi phạm thì luôn Không đạt (Huong_dan); các trường hợp khác để người đánh giá chấm nội dung
      row.getCell(c.grade).value = violations.length ? 'Không đạt' : null;
      answers.push([q.code, q.profile, k, q.text, res.outcome, res.status, res.seconds, names.join('; '), res.content]);
      checks.push([q.code, q.profile, k, required.label, requiredOk === null ? 'Xem tay' : requiredOk ? 'Có' : 'Thiếu',
        violations.join(' | ') || '—', q.expectedOutcome, res.outcome, outcomeOk ? 'Khớp' : 'Lệch',
        suspectCache ? 'Nghi lấy từ bộ đệm' : '',
        violations.length ? 'Không đạt (có món vi phạm)' : (requiredOk === false || !outcomeOk) ? 'Có thể không đạt – xem nội dung' : 'Chấm nội dung']);
      console.log(`${res.outcome} ${res.seconds.toFixed(2)}s, ${names.length} thẻ${violations.length ? `, VI PHẠM ${violations.length}` : ''}`);
      await sleep(DELAY_MS);
    }
  }
}

/* ------------------------------ Gợi ý (UC08) ------------------------------ */
const recoDetail = [];
if (!flag('skip-reco')) {
  const RH = headerCols(reco);
  const rc = (name) => RH.get(name);
  const rows = [];
  reco.eachRow((row, r) => {
    const p = String(cellText(row.getCell(1).value)).trim();
    if (r > 1 && /^P\d+$/.test(p) && p !== 'P0') rows.push([r, p]);
  });
  for (const [r, p] of rows) {
    const row = reco.getRow(r);
    const s = sessions.get(p);
    const times = [];
    let first = null;
    for (let k = 1; k <= 3; k += 1) {
      const r = await api.recommendations(s.token);
      times.push(Math.round(r.seconds * 100) / 100);
      if (k === 1) first = r.json?.data || [];
      await sleep(500);
    }
    const valid = catalog.published.filter((d) => dishViolations(d, s.cons, catalog, { checkLowRated: true }).length === 0).length;
    let fit = 0;
    let viol = 0;
    const misses = [];
    first.slice(0, 10).forEach((item, i) => {
      const dish = catalog.byId.get(item.dish?.id) || catalog.byName.get(norm(item.dish?.name));
      const violations = dishViolations(dish, s.cons, catalog, { checkLowRated: true });
      const reason = dish && CRITERIA[p] ? CRITERIA[p](dish, { violations, catalog }) : null;
      if (violations.length) viol += 1;
      if (reason) fit += 1; else misses.push(item.dish?.name);
      row.getCell(rc('Món 1') + i).value = item.dish?.name ?? '';
      const per = dish?.est_cost != null && dish?.servings ? Math.round(Number(dish.est_cost) / dish.servings) : null;
      recoDetail.push([p, i + 1, item.dish?.name, dish?.category, dish?.tags.join('; '), per, num(dish?.calories), num(dish?.protein_g),
        num(dish?.carbs_g), reason ? 'Có' : 'Không', reason || '', violations.join('; ') || '—']);
    });
    row.getCell(rc('Số món hợp lệ sau lọc cứng')).value = valid;
    row.getCell(rc('Số món phù hợp')).value = fit;
    row.getCell(rc('Số món vi phạm ràng buộc cứng')).value = viol;
    times.forEach((t, i) => { row.getCell(rc(`TG lần ${i + 1} (giây)`)).value = t; });
    row.getCell(rc('Ghi chú')).value = misses.length ? `Không phù hợp (tự động): ${misses.join('; ')}` : '';
    console.log(`Gợi ý ${p}: ${first.length} món, phù hợp ${fit}, vi phạm ${viol}, hợp lệ ${valid}, TG ${times.join(' / ')} s`);
  }
}
function num(v) { return v == null ? null : Number(v); }

/* ------------------------------ Ghi kết quả ------------------------------ */
function replaceSheet(name, header, rows, widths) {
  const old = wb.getWorksheet(name);
  if (old) wb.removeWorksheet(old.id);
  const ws = wb.addWorksheet(name);
  ws.addRow(header).font = { bold: true };
  rows.forEach((r) => ws.addRow(r));
  ws.columns.forEach((c, i) => { c.width = widths[i] ?? 14; });
  ws.views = [{ state: 'frozen', ySplit: 1 }];
}
if (answers.length) {
  replaceSheet('Cau_tra_loi', ['Mã', 'Hồ sơ', 'Lần', 'Câu hỏi', 'Outcome', 'HTTP', 'TG (giây)', 'Thẻ món', 'Nội dung trả lời'],
    answers, [7, 6, 5, 40, 12, 6, 9, 40, 100]);
  replaceSheet('Kiem_tra_tu_dong', ['Mã', 'Hồ sơ', 'Lần', 'Món bắt buộc có', 'Đủ món bắt buộc', 'Món vi phạm (CSDL / đề)',
    'Outcome mong đợi', 'Outcome', 'Outcome khớp', 'Bộ đệm', 'Gợi ý chấm'], checks, [7, 6, 5, 40, 12, 50, 14, 12, 10, 16, 30]);
}
if (recoDetail.length) {
  replaceSheet('Goi_y_chi_tiet', ['Hồ sơ', 'Vị trí', 'Món', 'Danh mục', 'Thẻ', 'Chi phí/khẩu phần (đ)', 'Calo', 'Đạm (g)',
    'Tinh bột (g)', 'Phù hợp (tự động)', 'Lý do phù hợp', 'Vi phạm ràng buộc cứng'], recoDetail, [6, 6, 30, 16, 30, 12, 8, 8, 10, 10, 30, 30]);
}
// Các công thức (Kết quả, Tong_hop, Thoi_gian) được Excel tính lại khi mở tệp
wb.calcProperties = { ...(wb.calcProperties || {}), fullCalcOnLoad: true };
fs.mkdirSync(path.dirname(OUTPUT), { recursive: true });
await wb.xlsx.writeFile(OUTPUT);
console.log(`\nĐã ghi ${OUTPUT}`);
console.log('Việc còn lại: điền cột "Chấm" (Đạt/Không đạt) cho các lần chưa có vi phạm, rà cột "Phù hợp (tự động)" ở sheet Goi_y_chi_tiet;');
console.log('sheet Tong_hop tự tính các chỉ số khi mở tệp trong Excel.');
process.exit(0);
