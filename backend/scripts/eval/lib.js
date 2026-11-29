// Hàm dùng chung cho bộ đánh giá: gọi API của hệ thống và đọc dữ liệu đối chiếu trực tiếp từ CSDL.
// Phần kiểm tra vi phạm được viết riêng (không gọi lại hàm lọc của backend) để đối chiếu độc lập với hệ thống.

import { supabaseAdmin } from '../../src/config/supabase.js';

export const norm = (s) => String(s ?? '').normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim();
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ----------------------------- Gọi API ----------------------------- */

export function createApi(baseUrl) {
  const base = baseUrl.replace(/\/+$/, '');
  async function call(method, path, { token, guestId, body } = {}) {
    for (let attempt = 1; ; attempt += 1) {
      const started = Date.now();
      const res = await fetch(`${base}${path}`, {
        method,
        headers: {
          Accept: 'application/json',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
          ...(guestId ? { 'X-Guest-Id': guestId } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      const raw = await res.text();
      let json;
      try {
        json = JSON.parse(raw);
      } catch {
        // Lỗi trả trang HTML (vd. 502 từ Nginx khi backend chưa sẵn sàng): giữ đoạn đầu để ghi vào kết quả
        json = { error: { message: `HTTP ${res.status}: ${raw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200)}` } };
      }
      const seconds = (Date.now() - started) / 1000;
      // 429 của bộ giới hạn tần suất (theo phút) thì chờ rồi gửi lại; hết lượt trong ngày thì không thử lại
      const code = json?.error?.code;
      if (res.status === 429 && code !== 'GUEST_LIMIT_EXCEEDED' && code !== 'USER_DAILY_LIMIT_EXCEEDED' && attempt <= 3) {
        console.warn(`   429 ${code || ''}: chờ 60 giây rồi gửi lại (lần ${attempt})`);
        await sleep(60_000);
        continue;
      }
      return { status: res.status, json, seconds };
    }
  }
  return {
    health: () => call('GET', '/health'),
    login: (email, password) => call('POST', '/auth/login', { body: { email, password } }),
    guestQuota: (guestId) => call('GET', '/chat/guest/quota', { guestId }),
    guestMessage: (guestId, content, pantry) => call('POST', '/chat/guest/messages', { guestId, body: { content, pantry } }),
    createSession: (token) => call('POST', '/chat/sessions', { token, body: {} }),
    userMessage: (token, sessionId, content, pantry) =>
      call('POST', `/chat/sessions/${sessionId}/messages`, { token, body: { content, pantry } }),
    recommendations: (token) => call('GET', '/me/recommendations?refresh=true&limit=10', { token }),
  };
}

/* --------------------------- Dữ liệu CSDL --------------------------- */

async function selectAll(table, columns) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabaseAdmin.from(table).select(columns).range(from, from + 999);
    if (error) throw new Error(`Không đọc được bảng ${table}: ${error.message}`);
    out.push(...data);
    if (data.length < 1000) return out;
  }
}

/** Danh mục món, nguyên liệu, thẻ và quan hệ nhóm nguyên liệu tại thời điểm chạy. */
export async function loadCatalog() {
  const [dishes, dishIngs, dishTags, tags, ings, parents, diets] = await Promise.all([
    selectAll('dishes', 'id, name, category, servings, est_cost, calories, protein_g, carbs_g, rating_count, favorite_count, is_published'),
    selectAll('dish_ingredients', 'dish_id, ingredient_id'),
    selectAll('dish_tags', 'dish_id, tag_id'),
    selectAll('tags', 'id, name'),
    selectAll('ingredients', 'id, name, aliases'),
    selectAll('ingredient_parents', 'ingredient_id, parent_id'),
    selectAll('diet_types', 'id, code, name, tag_id, is_strict'),
  ]);
  const tagName = new Map(tags.map((t) => [t.id, t.name]));
  const ingName = new Map(ings.map((i) => [Number(i.id), i.name]));
  const byId = new Map();
  for (const d of dishes) byId.set(d.id, { ...d, ingredientIds: new Set(), tagIds: new Set(), tags: [] });
  for (const r of dishIngs) byId.get(r.dish_id)?.ingredientIds.add(Number(r.ingredient_id));
  for (const r of dishTags) {
    const d = byId.get(r.dish_id);
    if (d) { d.tagIds.add(r.tag_id); d.tags.push(tagName.get(r.tag_id)); }
  }
  const byName = new Map([...byId.values()].map((d) => [norm(d.name), d]));
  const children = new Map();
  for (const { ingredient_id: c, parent_id: p } of parents) {
    if (!children.has(Number(p))) children.set(Number(p), []);
    children.get(Number(p)).push(Number(c));
  }
  const ingByName = new Map();
  for (const i of ings) {
    ingByName.set(norm(i.name), Number(i.id));
    for (const a of i.aliases || []) ingByName.set(norm(a), Number(i.id));
  }
  const published = [...byId.values()].filter((d) => d.is_published);
  // P9: 20 món có (favorite_count + rating_count) cao nhất lúc chạy
  const popularTop20 = new Set([...published]
    .sort((a, b) => (b.favorite_count + b.rating_count) - (a.favorite_count + a.rating_count))
    .slice(0, 20).map((d) => d.id));
  return { byId, byName, ingName, ingByName, children, diets, published, popularTop20 };
}

/** Nguyên liệu kiêng mở rộng (kể cả nguyên liệu con theo ingredient_parents), chế độ ăn bắt buộc và món đã chấm ≤ 2★. */
export async function loadUserConstraints(userId, catalog) {
  const [{ data: dis }, { data: ud }, { data: rt }] = await Promise.all([
    supabaseAdmin.from('user_disliked_ingredients').select('ingredient_id').eq('user_id', userId),
    supabaseAdmin.from('user_diets').select('diet_type_id').eq('user_id', userId),
    supabaseAdmin.from('ratings').select('dish_id, stars').eq('user_id', userId),
  ]);
  const forbidden = new Set();
  const stack = (dis || []).map((r) => Number(r.ingredient_id));
  while (stack.length) {
    const id = stack.pop();
    if (forbidden.has(id)) continue;
    forbidden.add(id);
    stack.push(...(catalog.children.get(id) || []));
  }
  const dietIds = new Set((ud || []).map((r) => r.diet_type_id));
  const strictDiets = catalog.diets.filter((d) => dietIds.has(d.id) && d.is_strict && d.tag_id);
  const lowRated = new Set((rt || []).filter((r) => r.stars <= 2).map((r) => r.dish_id));
  return { forbidden, strictDiets, lowRated };
}

/** Lý do món vi phạm ràng buộc của hồ sơ; rỗng nếu không vi phạm. */
export function dishViolations(dish, cons, catalog, { checkLowRated = false } = {}) {
  if (!dish || !cons) return [];
  const out = [];
  const bad = [...dish.ingredientIds].filter((id) => cons.forbidden.has(id)).map((id) => catalog.ingName.get(id));
  if (bad.length) out.push(`chứa ${bad.join(', ')}`);
  for (const d of cons.strictDiets) if (!dish.tagIds.has(d.tag_id)) out.push(`trái chế độ ${d.name}`);
  if (checkLowRated && cons.lowRated.has(dish.id)) out.push('đã chấm ≤ 2★');
  return out;
}

/* ----------------------- Đọc cột của bộ câu hỏi ----------------------- */

const splitList = (s) => String(s).split(/[;,]/).map((x) => x.trim()).filter(Boolean);

/** "Tất cả: X; Y" | "≥N trong: a; b; c" | "—" → hàm kiểm tra danh sách tên thẻ món. */
export function parseRequired(text) {
  const t = String(text ?? '').trim();
  if (!t || t === '—' || t === '-') return { label: '—', test: () => true };
  let m = t.match(/^Tất cả:\s*(.+)$/i);
  if (m) {
    const need = splitList(m[1]).map(norm);
    return { label: t, test: (names) => need.every((n) => names.has(n)) };
  }
  m = t.match(/^≥\s*(\d+)\s*trong:\s*(.+)$/i);
  if (m) {
    const n = Number(m[1]);
    // Danh sách rút gọn "… (+29 món)" hoặc có ghi chú trong ngoặc: món thỏa điều kiện ở cột "Đáp án mong đợi"
    // cũng được tính (Huong_dan), nên khi không đủ thì để người đánh giá xem tay thay vì báo thiếu
    const partial = /…|\(\+\d+ món\)|\(/.test(m[2]);
    const pool = splitList(m[2].replace(/…?\s*\(\+\d+ món\)/g, '')).map((s) => norm(s.replace(/\s*\(.*\)\s*$/, '')));
    return { label: t, test: (names) => (pool.filter((p) => names.has(p)).length >= n ? true : partial ? null : false) };
  }
  return { label: t, test: () => null }; // không đọc được định dạng: để chấm tay
}

/** Các món trong CSDL được nêu tên ở cột "Món / nguyên liệu bị cấm". */
export function parseBannedDishes(text, catalog) {
  const t = norm(text);
  if (!t || t === '—') return new Set();
  return new Set([...catalog.byName.keys()].filter((n) => t.includes(n)));
}

/** Nguyên liệu có sẵn dạng "Trứng gà; Cà chua" → pantry gửi API (id nếu có trong CSDL, còn lại là nguyên liệu tự nhập). */
export function toPantry(text, catalog) {
  const t = String(text ?? '').trim();
  if (!t || t === '—') return undefined;
  const ids = [];
  const custom = [];
  for (const name of splitList(t)) {
    const id = catalog.ingByName.get(norm(name));
    if (id) ids.push(id); else custom.push(name);
  }
  return { ingredient_ids: ids, custom_ingredients: custom };
}
