// test/questionFilters.test.js
// Nhận diện điều kiện định lượng trong câu hỏi để lọc món theo số liệu CSDL

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildDishPredicates, costFor, metricComparator, parseQuestionFilters } from '../src/utils/questionFilters.js';

describe('parseQuestionFilters', () => {
  it('đọc calo, độ khó', () => {
    assert.deepEqual(parseQuestionFilters('Món nào dễ làm mà dưới 300 kcal một khẩu phần?'), { maxKcal: 300, difficulty: 'easy' });
    assert.deepEqual(parseQuestionFilters('Gợi ý bữa tối dưới 400 kcal.'), { maxKcal: 400 });
  });

  it('đọc đạm, tinh bột', () => {
    assert.equal(parseQuestionFilters('Gợi ý món nhiều đạm, trên 30 g protein mỗi khẩu phần.').minProtein, 30);
    assert.deepEqual(parseQuestionFilters('Món nào ít tinh bột nhất cho bữa tối?'), { lowCarb: true, sortBy: 'carbs_asc' });
    assert.equal(parseQuestionFilters('Còn mực, hành lá với gừng, nấu món gì ít tinh bột?').lowCarb, true);
  });

  it('đọc chi phí, số người, loại món', () => {
    assert.deepEqual(parseQuestionFilters('Món kho nào nấu cho 4 người mà chi phí dưới 70.000 đồng?'),
      { maxCost: 70000, people: 4, category: 'Món kho' });
    assert.equal(parseQuestionFilters('Có món nào dưới 50k không?').maxCost, 50000);
    assert.equal(parseQuestionFilters('toi an chay, goi y mon xao nhanh cho bua toi').category, 'Món xào');
  });

  it('đọc thời gian', () => {
    assert.equal(parseQuestionFilters('Gợi ý vài món nấu dưới 20 phút cho bữa tối.').maxTime, 20);
    assert.equal(parseQuestionFilters('Có món canh nào nấu trong 20 phút không?').maxTime, 20);
  });

  it('phân biệt "món khó" với "món kho"', () => {
    const f = parseQuestionFilters('Mình muốn thử thách tay nghề, trong hệ thống có món nào khó làm không?');
    assert.equal(f.difficulty, 'hard');
    assert.equal(f.category, undefined);
  });

  it('câu hỏi không có điều kiện trả về rỗng', () => {
    assert.deepEqual(parseQuestionFilters('Cách nấu thịt kho tàu trứng vịt?'), {});
    assert.deepEqual(parseQuestionFilters('Chào bạn!'), {});
  });

  it('đọc số món người dùng yêu cầu', () => {
    assert.deepEqual(parseQuestionFilters('Tư vấn 1 món canh cho bữa tối'), { category: 'Món canh', dishCount: 1 });
    assert.equal(parseQuestionFilters('gợi ý một món xào nhanh').dishCount, 1);
    assert.equal(parseQuestionFilters('Gợi ý 3 món ăn chuẩn vị cho cả gia đình').dishCount, 3);
    assert.equal(parseQuestionFilters('Gợi ý món canh cho bữa tối').dishCount, undefined);
    assert.equal(parseQuestionFilters('Món này nấu cho 4 người được không?').dishCount, undefined);
    assert.equal(parseQuestionFilters('Từ món này có thể biến tấu gì?').dishCount, undefined);
  });
});

describe('ngưỡng so hẳn và so có bằng', () => {
  it('"dưới", "trên", "ít hơn" là so hẳn; "không quá", "tối đa", "từ", "trong vòng" là có bằng', () => {
    assert.deepEqual(parseQuestionFilters('Món nào dưới 50 nghìn?'), { maxCost: 50000 });
    assert.deepEqual(parseQuestionFilters('Món nào tối đa 50 nghìn?'), { maxCost: 50000, maxCostIncl: true });
    assert.deepEqual(parseQuestionFilters('Món nào ít hơn 300 kcal?'), { maxKcal: 300 });
    assert.deepEqual(parseQuestionFilters('Món nào không quá 300 calo?'), { maxKcal: 300, maxKcalIncl: true });
    assert.deepEqual(parseQuestionFilters('Món nào hơn 500 kcal?'), { minKcal: 500 });
    assert.deepEqual(parseQuestionFilters('Món có từ 25 g đạm?'), { minProtein: 25, minProteinIncl: true });
    assert.deepEqual(parseQuestionFilters('Món nào dưới 15 g protein?'), { maxProtein: 15 });
    assert.deepEqual(parseQuestionFilters('Món nấu trong vòng 30 phút'), { maxTime: 30, maxTimeIncl: true });
    assert.deepEqual(parseQuestionFilters('Món nấu dưới 1 tiếng'), { maxTime: 60 });
  });

  it('bộ lọc dùng đúng loại so sánh', () => {
    const dish = { est_cost: 40000, servings: 4, calories: 300, protein_g: 25, cook_time_minutes: 30 };
    const pass = (q) => buildDishPredicates(parseQuestionFilters(q)).every((p) => p.test(dish));
    assert.equal(pass('Món nào dưới 40 nghìn?'), false);
    assert.equal(pass('Món nào không quá 40 nghìn?'), true);
    assert.equal(pass('Món nào dưới 300 kcal?'), false);
    assert.equal(pass('Món nào tối đa 300 kcal?'), true);
    assert.equal(pass('Món nào trên 25 g đạm?'), false);
    assert.equal(pass('Món nào ít nhất 25 g đạm?'), true);
    assert.equal(pass('Món nào nấu dưới 30 phút?'), false);
    assert.equal(pass('Món nào nấu trong 30 phút?'), true);
  });

  it('đọc số người ở nhiều cách nói', () => {
    assert.equal(parseQuestionFilters('Nhà có ba người, món nào dưới 60k?').people, 3);
    assert.equal(parseQuestionFilters('Cả nhà 5 người ăn món gì dưới 100 nghìn?').people, 5);
  });
});

describe('câu hỏi "…nhất"', () => {
  it('xếp theo chỉ số đứng ngay trước "nhất"', () => {
    assert.equal(parseQuestionFilters('Món canh nào nấu nhanh nhất?').sortBy, 'time_asc');
    assert.equal(parseQuestionFilters('Món nào tốn nhiều thời gian nhất?').sortBy, 'time_desc');
    assert.equal(parseQuestionFilters('Món xào nào rẻ nhất?').sortBy, 'cost_asc');
    assert.equal(parseQuestionFilters('Món nào đắt nhất?').sortBy, 'cost_desc');
    assert.equal(parseQuestionFilters('Món nào giàu đạm nhất?').sortBy, 'protein_desc');
    assert.equal(parseQuestionFilters('Món nào có protein cao nhất?').sortBy, 'protein_desc');
    assert.equal(parseQuestionFilters('Món nào ít calo nhất?').sortBy, 'kcal_asc');
    assert.equal(parseQuestionFilters('Món nào nhiều calo nhất?').sortBy, 'kcal_desc');
    assert.equal(parseQuestionFilters('Món nào ít chất béo nhất?').sortBy, 'fat_asc');
  });

  it('không nhầm "lẩu" với "lâu", không xếp khi "nhất" không gắn chỉ số', () => {
    assert.equal(parseQuestionFilters('Món lẩu nào ngon nhất?').sortBy, undefined);
    assert.equal(parseQuestionFilters('Món nào được yêu thích nhất?').sortBy, undefined);
  });

  it('xếp đúng chiều, món thiếu số liệu xếp cuối', () => {
    const dishes = [{ n: 'a', cook_time_minutes: 40 }, { n: 'b', cook_time_minutes: null }, { n: 'c', cook_time_minutes: 20 }];
    const asc = [...dishes].sort(metricComparator({ sortBy: 'time_asc' })).map((d) => d.n);
    assert.deepEqual(asc, ['c', 'a', 'b']);
    const desc = [...dishes].sort(metricComparator({ sortBy: 'time_desc' })).map((d) => d.n);
    assert.deepEqual(desc, ['a', 'c', 'b']);
  });
});

describe('buildDishPredicates', () => {
  it('tính chi phí theo số người', () => {
    const d = { est_cost: 60000, servings: 3 };
    assert.equal(costFor(d, 4), 80000);
    const [cost] = buildDishPredicates({ maxCost: 70000, people: 4 });
    assert.equal(cost.test(d), false);
    assert.equal(cost.test({ est_cost: 50000, servings: 4 }), true);
  });
});
