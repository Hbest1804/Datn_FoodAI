// Nhãn cho câu trả lời có công thức do AI soạn (không lấy từ CSDL).
// Chỉ dựa vào câu ghi chú mà prompt bắt mô hình viết, không đoán theo từ khóa "nguyên liệu", "các bước"...
// để câu trả lời chỉ nhắc tới nguyên liệu (vd. thông báo đã loại món chứa nguyên liệu dị ứng) không bị gắn nhãn nhầm.

export type ReferenceLabel = 'ai_recipe' | 'adjusted_recipe' | null;

export function getReferenceLabel(text: string, outcome?: string): ReferenceLabel {
  if (outcome === 'out_of_scope' || outcome === 'error') return null;
  const t = (text || '').toLowerCase();
  if (t.includes('công thức do ai đề xuất')) return 'ai_recipe';
  if (t.includes('công thức tham khảo đã điều chỉnh')) return 'adjusted_recipe';
  return null;
}

export const REFERENCE_LABEL_TEXT: Record<Exclude<ReferenceLabel, null>, string> = {
  ai_recipe: 'Gợi ý tham khảo (chưa có trong hệ thống)',
  adjusted_recipe: 'Công thức tham khảo đã điều chỉnh',
};
