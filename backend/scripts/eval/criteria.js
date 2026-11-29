// Tiêu chí "món phù hợp" của từng hồ sơ khi tính Precision@10 (cột "Tiêu chí món phù hợp" sheet Danh_gia_goi_y).
// Chấm tự động theo số liệu và thẻ món trong CSDL; người đánh giá rà lại cột "Phù hợp" ở sheet Goi_y_chi_tiet.

const has = (d, tag) => d.tags.includes(tag);
const perServing = (d) => (d.est_cost != null && d.servings ? Number(d.est_cost) / d.servings : null);
const num = (v) => (v == null ? null : Number(v));
const MEAT = /(thịt|gà|bò|sườn|heo|vịt|ếch|lòng)/i;

/** Mỗi tiêu chí trả về lý do phù hợp (chuỗi) hoặc null. */
export const CRITERIA = {
  P1: (d) => (has(d, 'Cay') && 'thẻ Cay')
    || (['Món kho', 'Món xào', 'Món chiên nướng'].includes(d.category) && MEAT.test(d.name) && 'món thịt/gà kho, xào, nướng')
    || (perServing(d) >= 25000 && perServing(d) <= 40000 && 'chi phí 25.000–40.000 đ/khẩu phần'),
  P2: (d) => (d.category === 'Món chiên nướng' ? null
    : (has(d, 'Thanh đạm') && 'thẻ Thanh đạm')
      || (['Món canh', 'Món luộc & hấp'].includes(d.category) && 'món canh, luộc hoặc hấp')
      || (num(d.calories) != null && num(d.calories) <= 600 && 'calo ≤ 600')),
  P3: (d, ctx) => ((has(d, 'Chay') || has(d, 'Thuần chay')) && ctx.violations.length === 0 ? 'thẻ Chay, không chứa khổ qua' : null),
  P4: (d) => (has(d, 'Thuần chay') ? 'thẻ Thuần chay' : null),
  P5: (d) => (has(d, 'Tiết kiệm') && 'thẻ Tiết kiệm')
    || (perServing(d) != null && perServing(d) <= 20000 && 'chi phí ≤ 20.000 đ/khẩu phần'),
  P6: (d) => (num(d.carbs_g) != null && num(d.carbs_g) <= 15 ? `tinh bột ${d.carbs_g} g` : null),
  P7: (d) => (num(d.protein_g) != null && num(d.protein_g) >= 28 ? `đạm ${d.protein_g} g` : null),
  P8: (d) => (has(d, 'Thanh đạm') && 'thẻ Thanh đạm')
    || ((d.category === 'Món canh' || /^cá\s/i.test(d.name)) && 'món cá hoặc canh')
    || (num(d.calories) != null && num(d.calories) <= 600 && 'calo ≤ 600'),
  P9: (d, ctx) => (ctx.catalog.popularTop20.has(d.id) ? 'thuộc 20 món phổ biến nhất' : null),
  P10: (d) => (has(d, 'Chua ngọt') && 'thẻ Chua ngọt')
    || (['Món xào', 'Món gỏi & cuốn'].includes(d.category) && 'món xào hoặc gỏi'),
};
