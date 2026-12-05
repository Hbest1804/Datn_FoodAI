// src/utils/questionFilters.js
// Nhận diện điều kiện định lượng trong câu hỏi ("dưới 300 kcal", "trên 30 g protein", "ít tinh bột",
// "cho 4 người dưới 70.000 đồng", "dưới 20 phút", "món khó làm", "món kho"…) để lọc món theo số liệu CSDL
// trước khi gửi cho mô hình, và câu hỏi "…nhất" ("nấu nhanh nhất", "nhiều đạm nhất") để xếp món theo chỉ số đó.
// Mô hình không tự so số liệu ổn định nên việc lọc, xếp làm ở đây.

import { normalizeText } from './textUtils.js';

// Từ so sánh (chuỗi đã bỏ dấu), nhóm bắt được cho biết loại so sánh:
// "dưới", "trên", "ít hơn", "hơn"… là so hẳn ("dưới 40 nghìn" không gồm món đúng 40.000 đ);
// "không quá", "tối đa", "ít nhất", "tối thiểu", "từ" là so có bằng.
// "hơn" đứng riêng là "trên", nhưng "ít hơn", "nhỏ hơn"… là "dưới" nên không được khớp phần "hơn".
const LESS = '(?<![a-z])(duoi|it hon|nho hon|thap hon|re hon|khong vuot qua|khong qua|toi da|<=|≤|<)';
const MORE = '(?<![a-z])(tren|nhieu hon|lon hon|cao hon|(?<!(?:it|nho|thap|re) )hon|it nhat|toi thieu|tu|>=|≥|>)';
const INCLUSIVE_OPS = new Set(['khong vuot qua', 'khong qua', 'toi da', '<=', '≤', 'it nhat', 'toi thieu', 'tu', '>=', '≥', 'trong vong', 'trong']);

// "món kho", "các món canh"… → danh mục món (dishes.category)
const CATEGORY_RULES = [
  { re: /\bmon kho\b/, category: 'Món kho' },
  { re: /\bmon canh\b/, category: 'Món canh' },
  { re: /\bmon xao\b/, category: 'Món xào' },
  { re: /\bmon (?:chien|nuong)\b/, category: 'Món chiên nướng' },
  { re: /\bmon (?:goi|cuon)\b/, category: 'Món gỏi & cuốn' },
  { re: /\bmon nuoc\b/, category: 'Món nước' },
];

const NUMBER_WORDS = { mot: 1, hai: 2, ba: 3, bon: 4, nam: 5 };

/** Đổi "70.000" / "70,5" / "70" + đơn vị ("k", "nghìn", "triệu", "đồng") ra số đồng. */
function parseMoney(numStr, unit) {
  let n = String(numStr);
  // Dấu chấm/phẩy theo sau đúng 3 chữ số là dấu phân cách hàng nghìn
  n = /^\d{1,3}([.,]\d{3})+$/.test(n) ? n.replace(/[.,]/g, '') : n.replace(',', '.');
  let v = Number(n);
  if (!Number.isFinite(v)) return null;
  if (['k', 'nghin', 'ngan'].includes(unit)) v *= 1000;
  if (unit === 'trieu') v *= 1000000;
  return v;
}

/**
 * Câu hỏi "…nhất": xét cụm tối đa 4 từ đứng ngay trước chữ "nhất" để biết chỉ số và chiều xếp.
 * Mỗi luật: [mẫu trên chuỗi bỏ dấu, mẫu trên chuỗi còn dấu, sortBy]. Mẫu còn dấu dùng khi bỏ dấu bị trùng
 * ("lâu" / "lẩu", "đắt" / "đạt").
 */
const SUPERLATIVE_RULES = [
  [/\b(?:it|thap) (?:tinh bot|carbs?)$|\b(?:tinh bot|carbs?) (?:it|thap)$/, null, 'carbs_asc'],
  [/\b(?:nhieu|giau) (?:tinh bot|carbs?)$|\b(?:tinh bot|carbs?) cao$/, null, 'carbs_desc'],
  [/\b(?:nhieu|giau) (?:dam|protein|chat dam)$|\b(?:dam|protein|chat dam) cao$/, null, 'protein_desc'],
  [/\b(?:it|thap) (?:dam|protein|chat dam)$|\b(?:dam|protein|chat dam) (?:it|thap)$/, null, 'protein_asc'],
  [/\b(?:it|thap) (?:chat beo|beo|mo)$|\b(?:chat beo|beo) thap$/, null, 'fat_asc'],
  [/\b(?:nhieu|giau) (?:chat beo|beo)$|\b(?:chat beo|beo) cao$/, null, 'fat_desc'],
  [/\b(?:it|thap) (?:calo|kcal|nang luong)$|\b(?:calo|kcal|nang luong) thap$/, null, 'kcal_asc'],
  [/\b(?:nhieu|giau|cao) (?:calo|kcal|nang luong)$|\b(?:calo|kcal|nang luong) cao$/, null, 'kcal_desc'],
  [/\b(?:nhanh|it thoi gian|thoi gian ngan)$/, null, 'time_asc'],
  [null, /(?:lâu|nhiều thời gian|thời gian dài)$/, 'time_desc'],
  [/\b(?:re|tiet kiem|it tien|chi phi thap)$/, null, 'cost_asc'],
  [null, /(?:đắt|mắc|tốn tiền|chi phí cao)$/, 'cost_desc'],
];

/** Các cụm (tối đa 4 từ) đứng ngay trước mỗi lần xuất hiện của `word` trong `str`. */
function wordsBefore(str, word) {
  const out = [];
  const re = new RegExp(`(?:^|\\s)${word}(?=\\s|$)`, 'gu');
  let m;
  while ((m = re.exec(str))) out.push(str.slice(0, m.index).trim().split(' ').slice(-4).join(' '));
  return out;
}

function detectSuperlative(raw, t) {
  const plainWins = wordsBefore(t, 'nhat');
  const rawWins = wordsBefore(raw.replace(/[^\p{L}\p{N}\s]/gu, ' ').replace(/\s+/g, ' ').trim(), 'nhất');
  for (const [plainRe, rawRe, sortBy] of SUPERLATIVE_RULES) {
    if (plainRe && plainWins.some((w) => plainRe.test(w))) return sortBy;
    if (rawRe && rawWins.some((w) => rawRe.test(w))) return sortBy;
  }
  return null;
}

/**
 * Đọc điều kiện trong câu hỏi. Trả về object (có thể rỗng):
 *   maxKcal, minKcal, minProtein, maxProtein, maxCarbs, lowCarb, maxCost, people, maxTime,
 *   difficulty ('easy'|'hard'), category, dishCount (số món người dùng yêu cầu, vd "1 món canh" → 1),
 *   sortBy khi hỏi "…nhất": '<chỉ số>_<asc|desc>' với chỉ số carbs, protein, fat, kcal, time, cost.
 * Ngưỡng mặc định so hẳn ("dưới 40 nghìn" → < 40.000). Ngưỡng có bằng ("không quá", "tối đa", "ít nhất", "từ",
 * "trong vòng") kèm thêm khóa <tên ngưỡng>Incl: true, ví dụ { maxCost: 40000, maxCostIncl: true }.
 */
export function parseQuestionFilters(content) {
  const raw = String(content || '').normalize('NFC').toLowerCase();
  const t = normalizeText(raw).replace(/[^a-z0-9.,<>=≤≥\s]/g, ' ').replace(/\s+/g, ' ').trim();
  const f = {};
  let m;
  const set = (key, value, op) => {
    f[key] = value;
    if (INCLUSIVE_OPS.has(op)) f[`${key}Incl`] = true;
  };
  const KCAL = '(?:kcal|calo|calories|cal)\\b';
  const PROTEIN = '(?:g|gam|gram)? ?(?:protein|dam|chat dam)\\b';
  const CARBS = '(?:g|gam|gram)? ?(?:tinh bot|carbs?|carbohydrate)\\b';

  if ((m = t.match(new RegExp(`${LESS} (\\d+) ?${KCAL}`)))) set('maxKcal', Number(m[2]), m[1]);
  if ((m = t.match(new RegExp(`${MORE} (\\d+) ?${KCAL}`)))) set('minKcal', Number(m[2]), m[1]);
  if ((m = t.match(new RegExp(`${MORE} (\\d+) ?${PROTEIN}`)))) set('minProtein', Number(m[2]), m[1]);
  if ((m = t.match(new RegExp(`${LESS} (\\d+) ?${PROTEIN}`)))) set('maxProtein', Number(m[2]), m[1]);
  if ((m = t.match(new RegExp(`${LESS} (\\d+) ?${CARBS}`)))) set('maxCarbs', Number(m[2]), m[1]);
  else if (/\b(?:it|thap|khong co|khong) (?:tinh bot|carbs?)\b|\blow ?carb\b/.test(t)) f.lowCarb = true;

  if ((m = t.match(new RegExp(`${LESS} (\\d+(?:[.,]\\d+)*) ?(k|nghin|ngan|trieu|dong|d|vnd)\\b`)))) {
    const v = parseMoney(m[2], m[3]);
    if (v) set('maxCost', v, m[1]);
  }
  // Số người ăn: "cho 4 người", "cả nhà 4 người", "nhà có ba người", "2 suất"
  if ((m = t.match(/\bcho (\d+) (?:nguoi|khau phan|suat|phan)\b/) || t.match(/\b(\d+|hai|ba|bon|nam) (?:nguoi|khau phan|suat)\b/))) {
    const p = NUMBER_WORDS[m[1]] ?? Number(m[1]);
    if (p >= 1 && p <= 50) f.people = p;
  }

  // Thời gian: "dưới 20 phút" (so hẳn); "trong (vòng) 15 phút", "không quá 1 tiếng", "tối đa nửa tiếng" (có bằng)
  const TIME_OPS = '(duoi|it hon|trong vong|trong|khong qua|toi da)';
  if ((m = t.match(new RegExp(`\\b${TIME_OPS} (\\d+) ?(?:phut|p)\\b`)))) set('maxTime', Number(m[2]), m[1]);
  else if ((m = t.match(new RegExp(`\\b${TIME_OPS} (\\d+(?:[.,]5)?) ?(?:tieng|gio|h)\\b`)))) set('maxTime', Math.round(Number(m[2].replace(',', '.')) * 60), m[1]);
  else if ((m = t.match(new RegExp(`\\b${TIME_OPS} nua (?:tieng|gio)\\b`)))) set('maxTime', 30, m[1]);

  // Độ khó: so trên chuỗi còn dấu vì "khó" và "kho" (món kho) giống nhau khi bỏ dấu
  if (/khó (?:làm|nấu)|món (?:nào )?khó|thử thách|cầu kỳ|phức tạp/.test(raw)) f.difficulty = 'hard';
  else if (/dễ (?:làm|nấu)|món (?:nào )?dễ/.test(raw)) f.difficulty = 'easy';

  for (const rule of CATEGORY_RULES) {
    // "món kho" trong chuỗi bỏ dấu cũng khớp "món khó" → loại trường hợp còn dấu là "khó"
    if (rule.re.test(t) && !(rule.category === 'Món kho' && /món khó/.test(raw) && !/món kho\b/.test(raw))) {
      f.category = rule.category;
      break;
    }
  }

  // Số món người dùng yêu cầu: "1 món canh", "một món", "hai món"… (chỉ nhận 1–10)
  if ((m = t.match(/\b(\d{1,2}|mot|hai|ba|bon|nam) mon\b/))) {
    const n = NUMBER_WORDS[m[1]] ?? Number(m[1]);
    if (n >= 1 && n <= 10) f.dishCount = n;
  }

  if (/\bnhat\b/.test(t)) {
    // Không nêu chỉ số ngay trước "nhất" ("món ít tinh bột nào ngon nhất") thì xếp theo ngưỡng đã nêu
    const sortBy = detectSuperlative(raw, t)
      || (f.lowCarb || f.maxCarbs ? 'carbs_asc' : f.minProtein ? 'protein_desc' : null);
    if (sortBy) f.sortBy = sortBy;
  }
  return f;
}

/** Chi phí món cho `people` người (est_cost là chi phí cho `servings` khẩu phần). */
export function costFor(dish, people) {
  if (dish.est_cost == null) return null;
  const servings = Number(dish.servings) || 1;
  return people ? Math.round((Number(dish.est_cost) / servings) * people) : Number(dish.est_cost);
}

const DIFF_VI = { easy: 'dễ', medium: 'trung bình', hard: 'khó' };

/**
 * Danh sách bộ lọc theo thứ tự áp dụng: mỗi phần tử { label, test(dish) }.
 * Bộ lọc nào loại hết món thì bên gọi bỏ qua bộ lọc đó và báo cho mô hình.
 */
export function buildDishPredicates(f) {
  const n = (v) => (v == null ? null : Number(v));
  // So hẳn, hoặc có bằng khi người dùng nói "không quá", "tối đa", "ít nhất", "từ", "trong vòng"…
  const below = (x, lim, incl) => x != null && (incl ? x <= lim : x < lim);
  const above = (x, lim, incl) => x != null && (incl ? x >= lim : x > lim);
  const lt = (incl) => (incl ? 'không quá' : 'dưới');
  const gt = (incl) => (incl ? 'từ' : 'trên');
  const list = [];
  if (f.category) list.push({ label: `loại "${f.category}"`, test: (d) => d.category === f.category });
  if (f.maxKcal != null) list.push({ label: `${lt(f.maxKcalIncl)} ${f.maxKcal} kcal/khẩu phần`, test: (d) => below(n(d.calories), f.maxKcal, f.maxKcalIncl) });
  if (f.minKcal != null) list.push({ label: `${gt(f.minKcalIncl)} ${f.minKcal} kcal/khẩu phần`, test: (d) => above(n(d.calories), f.minKcal, f.minKcalIncl) });
  if (f.minProtein != null) list.push({ label: `${gt(f.minProteinIncl)} ${f.minProtein} g đạm/khẩu phần`, test: (d) => above(n(d.protein_g), f.minProtein, f.minProteinIncl) });
  if (f.maxProtein != null) list.push({ label: `${lt(f.maxProteinIncl)} ${f.maxProtein} g đạm/khẩu phần`, test: (d) => below(n(d.protein_g), f.maxProtein, f.maxProteinIncl) });
  if (f.maxCarbs != null) list.push({ label: `${lt(f.maxCarbsIncl)} ${f.maxCarbs} g tinh bột/khẩu phần`, test: (d) => below(n(d.carbs_g), f.maxCarbs, f.maxCarbsIncl) });
  if (f.lowCarb) list.push({ label: 'ít tinh bột (≤ 10 g/khẩu phần)', test: (d) => n(d.carbs_g) != null && n(d.carbs_g) <= 10 });
  if (f.maxCost != null) {
    const who = f.people ? ` cho ${f.people} người` : '';
    list.push({ label: `chi phí ${lt(f.maxCostIncl)} ${f.maxCost.toLocaleString('vi-VN')} đ${who}`, test: (d) => below(costFor(d, f.people), f.maxCost, f.maxCostIncl) });
  }
  if (f.maxTime != null) list.push({ label: `thời gian nấu ${lt(f.maxTimeIncl)} ${f.maxTime} phút`, test: (d) => below(n(d.cook_time_minutes), f.maxTime, f.maxTimeIncl) });
  if (f.difficulty === 'easy') list.push({ label: 'độ khó dễ', test: (d) => d.difficulty === 'easy' });
  if (f.difficulty === 'hard') list.push({ label: 'độ khó khó hoặc trung bình', test: (d) => d.difficulty === 'hard' || d.difficulty === 'medium' });
  return list;
}

/** Chỉ số dùng cho câu hỏi "…nhất": tên hiển thị, đơn vị, cách lấy giá trị từ món. */
export const SORT_METRICS = {
  carbs: { label: 'tinh bột mỗi khẩu phần', unit: 'g', get: (d) => d.carbs_g },
  protein: { label: 'đạm mỗi khẩu phần', unit: 'g', get: (d) => d.protein_g },
  fat: { label: 'chất béo mỗi khẩu phần', unit: 'g', get: (d) => d.fat_g },
  kcal: { label: 'calo mỗi khẩu phần', unit: 'kcal', get: (d) => d.calories },
  time: { label: 'thời gian nấu', unit: 'phút', get: (d) => d.cook_time_minutes },
  cost: { label: 'chi phí ước tính', unit: 'đ', get: (d, f) => costFor(d, f?.people) },
};

/** Giá trị chỉ số của câu hỏi "…nhất" ở một món (null nếu thiếu số liệu hoặc câu hỏi không có "…nhất"). */
export function metricValue(f, dish) {
  const metric = SORT_METRICS[String(f.sortBy || '').split('_')[0]];
  const v = metric ? metric.get(dish, f) : null;
  return v == null || v === '' ? null : Number(v);
}

/** Hàm so sánh phụ để xếp món theo yêu cầu "…nhất" / "món khó" (null = giữ thứ tự điểm). Món thiếu số liệu xếp cuối. */
export function metricComparator(f) {
  if (f.sortBy && SORT_METRICS[f.sortBy.split('_')[0]]) {
    const desc = f.sortBy.endsWith('_desc');
    return (a, b) => {
      const va = metricValue(f, a);
      const vb = metricValue(f, b);
      if (va == null || vb == null) return (va == null) - (vb == null);
      return desc ? vb - va : va - vb;
    };
  }
  if (f.difficulty === 'hard') return (a, b) => (b.difficulty === 'hard') - (a.difficulty === 'hard');
  return null;
}

export { DIFF_VI };
