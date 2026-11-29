// src/services/aiService.js
// Dịch vụ gọi mô hình Gemini cho chatbot ẩm thực – phản hồi nhanh, tự chuyển sang mô hình dự phòng khi lỗi

import crypto from 'crypto';
import { env } from '../config/appConfig.js';
import { readJsonReply } from '../utils/jsonReply.js';

class AIServiceError extends Error {
  constructor(code, message, status = 500) {
    super(message);
    this.name = 'AIServiceError';
    this.code = code;
    this.status = status;
  }
}

// ── 1. Bộ nhớ đệm trong máy chủ giúp trả lời tức thì câu hỏi lặp lại ─────────
const responseCache = new Map();
const CACHE_TTL_MS = 30 * 60 * 1000; // 30 phút TTL

function getCacheKey(prefix, content, fridge = {}, extra = '') {
  const normContent = (content || '').toLowerCase().trim().replace(/\s+/g, ' ');
  const fridgeParts = [...(fridge.ingredient_names || []), ...(fridge.custom_ingredients || [])].sort().join(',');
  const hash = crypto.createHash('md5').update(`${normContent}|${fridgeParts}|${extra}`).digest('hex');
  return `${prefix}:${hash}`;
}

function getFromCache(key) {
  if (!env.gemini.responseCache) return null;
  const entry = responseCache.get(key);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) {
    responseCache.delete(key);
    return null;
  }
  return entry.data;
}

function setToCache(key, data) {
  if (!env.gemini.responseCache) return; // tắt bằng CHAT_RESPONSE_CACHE=false
  // Giữ tối đa 300 mục trong bộ nhớ đệm để tiết kiệm bộ nhớ
  if (responseCache.size > 300) {
    const firstKey = responseCache.keys().next().value;
    if (firstKey) responseCache.delete(firstKey);
  }
  responseCache.set(key, {
    data,
    expiresAt: Date.now() + CACHE_TTL_MS,
  });
}

// ── 2. Câu trả lời soạn sẵn cho các câu hỏi gợi ý nhanh thường gặp ──────────
const PRESEEDED_QUICK_REPLIES = {
  'gợi ý món canh cho bữa trưa nhanh gọn': {
    type: 'recipe',
    content: `Chào bạn! Cho bữa trưa nhanh gọn mà vẫn thanh mát, ngon miệng, **ChefAI** gợi ý bạn 3 món canh chuẩn vị chỉ tốn 10 - 15 phút:

1. **Canh trứng cà chua hành hoa (10 phút):**
   - *Nguyên liệu:* 2 quả trứng gà, 2 quả cà chua, hành tím, hành lá, ngò rí.
   - *Cách làm:* Phi thơm hành, xào mềm cà chua tạo màu đỏ đẹp. Thêm nước sôi, nêm 1 thìa nước mắm + hạt nêm. Đánh tan trứng rồi rót từ từ vào nồi, khuấy nhẹ tạo vân hoa. Tắt bếp rắc tiêu và hành lá.
   - *Ưu điểm:* Vị chua ngọt thanh nhẹ, dễ nuốt, giải nhiệt cực tốt.

2. **Canh thịt băm nấu rau ngót (15 phút):**
   - *Nguyên liệu:* 100g thịt nạc xay, 1 bó rau ngót, hành tím băm.
   - *Cách làm:* Vò sơ rau ngót cho mềm. Xào thịt băm chín tới với chút gia vị, đổ nước vào đun sôi rồi thả rau ngót, nấu thêm 2-3 phút là hoàn thành.
   - *Ưu điểm:* Giàu sắt, chất xơ, nước canh ngọt tự nhiên từ thịt.

3. **Canh ngao/nghêu nấu chua (15 phút):**
   - *Nguyên liệu:* 300g ngao, 1 quả cà chua, 1/4 quả dứa, hành, thì là.
   - *Cách làm:* Luộc ngao mở miệng lấy nước trong. Xào thơm cà chua, dứa, đổ nước luộc ngao vào đun sôi, cho ruột ngao và thì là vào rồi tắt bếp.

💡 *Mẹo bếp trưởng:* Luôn dùng nước sôi khi nấu canh để giữ trọn màu xanh tươi của rau và tiết kiệm thời gian nấu!`,
  },
  'cách xào rau muống xanh giòn không bị thâm?': {
    type: 'recipe',
    content: `Để có đĩa **Rau muống xào tỏi xanh mướt, giòn sần sật** như ngoài hàng, bạn chỉ cần áp dụng 4 bí quyết cốt lõi sau:

1. **Chần rau qua nước sôi ngập muối:**
   - Đun nồi nước thật sôi, cho **1 thìa cafe muối hạt**.
   - Thả rau muống vào, đảo nhanh ngập nước trong **30 - 45 giây**.
   - Vớt ngay ra thau **nước đá lạnh** ngâm 3 phút rồi để ráo. (Bước sốc nhiệt này giúp diệp lục giữ nguyên màu xanh biếc và rau cực kỳ giòn).

2. **Xào trên lửa lớn (High Heat):**
   - Đặt chảo lên bếp thật nóng, cho mỡ heo (hoặc dầu ăn) vào phi thơm 2/3 lượng tỏi băm.
   - Thả rau vào đảo thật nhanh tay với lửa to nhất.

3. **Nêm gia vị vừa đủ:**
   - Nêm 1 thìa cafe dầu hào + chút hạt nêm. Tránh dùng nhiều nước mắm trực tiếp khi xào vì dễ làm rau ngả màu sẫm.

4. **Tỏi phi 2 lần:**
   - Trước khi tắt bếp, cho nốt 1/3 lượng tỏi sống băm còn lại vào đảo đều để dậy mùi thơm nồng nàn.

✨ *Chúc bạn thành công với đĩa rau muống giòn ngon, chuẩn vị cơm nhà!*`,
  },
  'có trứng và cà chua thì nấu món gì ngon?': {
    type: 'recipe',
    content: `Với **Trứng và Cà chua**, bạn có thể chế biến ngay những món ăn kinh điển cực kỳ thơm ngon, hao cơm và giàu dinh dưỡng:

1. **Trứng sốt cà chua kiểu truyền thống (Hao cơm nhất):**
   - Đánh tan trứng cùng chút mắm, rán vàng xốp rồi xắt miếng vừa ăn.
   - Xào mềm nhừ cà chua với hành tím, nêm đường, mắm, hạt nêm tạo sốt sền sệt.
   - Cho trứng vào đảo đều trong 1 phút để ngấm sốt, rắc hành lá thái nhỏ.

2. **Trứng xào cà chua mềm mịn (Chinese Style):**
   - Rán trứng vừa chín tới hơi lòng đào rồi trút ra đĩa riêng.
   - Xào cà chua mọng nước, thêm 1 thìa tương cà + xíu đường.
   - Đổ trứng vào đảo nhẹ tay cho quyện sốt mềm tan trong miệng.

3. **Canh cà chua trứng mây (Canh nhanh nhất):**
   - Xào cà chua tạo nước dùng đỏ tươi, đun sôi, hạ lửa và rót trứng từ từ xoay tròn để tạo từng lớp vân mây bông xốp đẹp mắt.

💡 *Giá trị dinh dưỡng:* Cà chua chứa Lycopene (chống oxy hóa mạnh) hòa tan rất tốt trong chất béo của lòng đỏ trứng, là bộ đôi bồi bổ sức khỏe tuyệt vời!`,
  },
  'cách khử mùi tanh của cá hồi hiệu quả?': {
    type: 'recipe',
    content: `Cá hồi rất giàu Omega-3 nhưng có mùi tanh đặc trưng nếu không xử lý đúng cách. Dưới đây là **3 cách khử mùi tanh cá hồi nhanh và triệt để nhất**:

1. **Ngâm với sữa tươi không đường (Hiệu quả số 1):**
   - Rửa sơ cá hồi, ngâm miếng cá ngập trong sữa tươi không đường từ **10 - 15 phút**.
   - Vớt ra dùng khăn giấy thực phẩm thấm khô (không cần rửa lại với nước).
   - *Lý do:* Protein trong sữa sẽ liên kết và hút sạch hợp chất gây mùi tanh (Trimethylamine), đồng thời giúp thịt cá mềm thơm và ngọt hơn.

2. **Dùng rượu trắng và gừng đập dập:**
   - Giã nát 1 củ gừng nhỏ hòa cùng 2 thìa canh rượu trắng.
   - Thoa đều lên miếng cá hồi trong **2 - 3 phút**, sau đó rửa lại bằng nước sạch và thấm khô ráo.

3. **Dùng nước cốt chanh pha loãng & muối:**
   - Pha nước ấm loãng với chút muối và nước cốt 1/2 quả chanh, nhúng cá hồi nhanh khoảng 1 phút rồi vớt ra thấm khô. Không ngâm lâu vì axit chanh sẽ làm chín tái thịt cá.

💡 *Lưu ý quan trọng:* Sau khi sơ chế, luôn dùng khăn sạch thấm thật khô bề mặt cá trước khi tẩm ướp để khi áp chảo/nướng cá không bị nát và không còn vương mùi tanh!`,
  },
  'cách làm nước sốt mè rang thanh đạm tại nhà': {
    type: 'recipe',
    content: `Công thức làm **Nước sốt mè rang béo bùi, sánh mịn, thanh đạm** cực chuẩn để chấm salad hoặc cuốn gỏi:

🥣 **Nguyên liệu chuẩn bị:**
- 3 thìa canh mè trắng (vừng trắng)
- 2 thìa canh sốt Mayonnaise (hoặc sữa chua Hy Lạp nếu ăn Eat Clean giảm cân)
- 1 thìa canh nước tương (xì dầu)
- 1 thìa canh giấm gạo (hoặc giấm táo)
- 1 thìa canh dầu mè nguyên chất
- 1 thìa cafe mật ong (hoặc đường ăn kiêng)

👨‍🍳 **Các bước thực hiện:**
1. **Rang mè:** Cho mè trắng vào chảo rang lửa nhỏ đều tay đến khi mè chuyển sang màu vàng óng và thơm nức.
2. **Nghiền mè:** Cho 2/3 lượng mè vào cối giã mịn (hoặc máy xay nhỏ) để tiết ra tinh dầu thơm béo. Giữ lại 1/3 hạt mè nguyên để tạo độ giòn lách tách khi ăn.
3. **Pha sốt:** Cho mè đã nghiền vào bát, thêm mayonnaise, nước tương, giấm, dầu mè và mật ong. Dùng phới khuấy đều thành hỗn hợp sánh mịn đồng nhất.
4. Thả nốt phần hạt mè rang nguyên hạt vào khuấy nhẹ.

Bảo quản trong hũ thủy tinh kín ở ngăn mát tủ lạnh được từ 7 - 10 ngày!`,
  },
  'gợi ý 3 món ăn chuẩn vị cho cả gia đình': {
    type: 'recipe',
    content: `ChefAI xin gợi ý mâm cơm gia đình 3 món cân bằng dinh dưỡng, thanh đạm và cực kỳ đưa cơm:

1. **Món mặn: Thịt ba chỉ kho tộ đậm đà (40 phút):**
   - Thịt ba chỉ thái vuông con chì, ướp nước mắm cốt, tiêu, hành tím băm và chút đường thốt nốt. Kho liu riu đến khi nước sốt keo màu cánh gián thơm phức.
2. **Món canh: Canh sườn non nấu sấu chua thanh (30 phút):**
   - Sườn chần sạch, hầm ngọt nước cùng sấu dầm và khoai sọ hoặc rau rút, vị chua dịu nhẹ xua tan mệt mỏi.
3. **Món xào: Đậu cô ve xào thịt bò giòn ngọt (15 phút):**
   - Đậu bẻ khúc xào lửa lớn cùng tỏi và thịt bò ướp dầu hào, vừa xanh giòn vừa bổ sung chất xơ và đạm chất lượng cao.

Mâm cơm này cung cấp đầy đủ đạm, chất xơ, vitamin và khoáng chất, phù hợp cho mọi lứa tuổi trong gia đình!`,
  },
  'tôi muốn 1 bữa cơm 5 người thì nên nấu những món gì': {
    type: 'recipe',
    content: `Chào bạn! Cho mâm cơm **5 người ăn** ngon miệng, đủ chất và hài hòa khẩu vị, **ChefAI** gợi ý thực đơn 4 món chuẩn vị cơm gia đình Việt:

1. **Món mặn chính: Thịt ba chỉ kho trứng cút (40 phút):**
   - *Định lượng:* 600g thịt ba chỉ + 15 quả trứng cút.
   - *Cách nấu:* Thịt xắt miếng vừa ăn, ướp nước mắm, hành tím, tiêu. Thắng nước màu caramel, kho cùng nước dừa tươi liu riu đến khi thịt mềm rục, trứng cút ngấm vị đậm đà.

2. **Món canh: Canh ngao nấu chua thanh mát (15 phút):**
   - *Định lượng:* 1kg ngao sống, 2 quả cà chua, 1/4 quả dứa, hành hoa, thì là.
   - *Cách nấu:* Luộc ngao lấy nước ngọt trong, xào thơm cà chua dứa rồi đun sôi lại, thả ruột ngao và rau thơm. Vị chua dịu giúp giải ngấy cực tốt.

3. **Món xào: Bò xào bông cải xanh và cà rốt (15 phút):**
   - *Định lượng:* 250g bắp bò/thăn bò, 1 cây súp lơ xanh, 1 củ cà rốt.
   - *Cách nấu:* Ướp bò với tỏi băm, dầu hào, tiêu. Xào lửa lớn nhanh tay để thịt bò mềm ngọt và súp lơ giữ độ giòn ngọt tự nhiên.

4. **Món rau ăn kèm: Dưa leo chẻ chấm sốt hoặc cà pháo giòn:**
   - Giúp kích thích vị giác và chống ngấy hiệu quả cho bữa cơm đông người.

💡 *Định lượng tinh bột:* 5 người lớn cần nấu khoảng 650g - 750g gạo (tương đương 4 - 5 lon sữa đặc). Mâm cơm này cung cấp đầy đủ đạm, chất xơ và vitamin cho cả gia đình!`,
  },
};

// Câu hỏi và khóa của bảng soạn sẵn được chuẩn hóa cùng một cách (chữ thường, bỏ dấu câu) để khóa có "?" vẫn khớp
const normQuickKey = (s) => (s || '').toLowerCase().trim().replace(/[?!.,]/g, '').trim();
const QUICK_REPLIES = new Map(Object.entries(PRESEEDED_QUICK_REPLIES).map(([k, v]) => [normQuickKey(k), v]));

// ── 3. Danh sách mô hình: mô hình cấu hình và các mô hình dự phòng ──────────
function getCandidateModels() {
  // Mô hình theo tài liệu API (mục 4.4.1, 4.6.4): gemini-3.5-flash-lite; các mô hình sau chỉ dùng khi mô hình chính lỗi
  const configured = env.gemini.model;
  const fallbackList = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite'];

  if (configured) {
    return [configured, ...fallbackList.filter((m) => m !== configured)];
  }
  return fallbackList;
}

/**
 * Gọi Gemini, tự chuyển sang mô hình dự phòng khi gặp lỗi 503 hoặc quá thời gian chờ.
 * Đảm bảo thời gian phản hồi nhanh nhất cho người dùng.
 */
async function callGeminiWithFailover({ prompt, maxOutputTokens = 900, temperature = 0.6 }) {
  if (!env.gemini.apiKey) {
    return null;
  }

  const models = getCandidateModels();
  let lastError = null;

  for (let idx = 0; idx < models.length; idx++) {
    const model = models[idx];
    // Gửi khóa API qua tiêu đề x-goog-api-key thay vì để lộ trên đường dẫn
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
    const controller = new AbortController();
    // Mô hình chính được 18 giây để sinh đầy đủ thực đơn, mô hình dự phòng 10 giây
    const timeoutDuration = idx === 0 ? 18000 : 10000;
    const timeoutId = setTimeout(() => controller.abort(), timeoutDuration);

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': env.gemini.apiKey,
        },
        signal: controller.signal,
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: {
            temperature,
            maxOutputTokens,
            // Bắt mô hình trả JSON thuần (không rào ```json, không chữ thừa trước/sau)
            responseMimeType: 'application/json',
          },
        }),
      });

      clearTimeout(timeoutId);

      // Mô hình bị 503 (quá tải) hoặc 429 thì thử ngay mô hình kế tiếp
      if (response.status === 503 || response.status === 429) {
        console.warn(`[AI Engine] Model ${model} bận (status ${response.status}), chuyển sang model kế tiếp...`);
        lastError = new AIServiceError('AI_SERVICE_ERROR', `Model ${model} đang bận`, 502);
        continue;
      }

      if (!response.ok) {
        const errText = await response.text();
        console.warn(`[AI Engine] Model ${model} trả về lỗi ${response.status}: ${errText.slice(0, 120)}`);
        lastError = new AIServiceError('AI_SERVICE_ERROR', `Lỗi model ${model}: ${response.status}`, 502);
        continue;
      }

      const data = await response.json();
      const candidate = data.candidates?.[0];
      // Ghép mọi phần văn bản (bỏ phần "thought" của mô hình có suy luận)
      const rawText = (candidate?.content?.parts || []).filter((p) => !p.thought).map((p) => p.text || '').join('');
      if (candidate?.finishReason === 'MAX_TOKENS') {
        console.warn(`[AI Engine] Model ${model} bị cắt do chạm maxOutputTokens=${maxOutputTokens}`);
      }

      if (rawText) {
        const tokenCount = data.usageMetadata?.totalTokenCount || Math.ceil((prompt.length + rawText.length) / 4);
        return { rawText, tokenCount, modelUsed: model };
      }
    } catch (err) {
      clearTimeout(timeoutId);
      if (err.name === 'AbortError') {
        console.warn(`[AI Engine] Model ${model} quá thời gian chờ (${timeoutDuration}ms), thử model dự phòng...`);
        lastError = new AIServiceError('AI_TIMEOUT', 'Dịch vụ AI quá thời gian chờ.', 504);
        continue;
      }
      // Lỗi mạng (DNS, rớt kết nối…) cũng là lỗi dịch vụ AI để API trả 502 và ghi nhận outcome = error
      console.warn(`[AI Engine] Model ${model} lỗi kết nối: ${err.message}`);
      lastError = err.name === 'AIServiceError'
        ? err
        : new AIServiceError('AI_SERVICE_ERROR', 'Không kết nối được dịch vụ AI.', 502);
    }
  }

  // Tất cả mô hình đều bận hoặc mạng gặp sự cố: ném lỗi để API trả 502/504
  throw lastError || new AIServiceError('AI_SERVICE_ERROR', 'Các mô hình AI đang bận.', 502);
}

/**
 * Sinh câu trả lời cho chatbot ở chế độ khách (mục 4.4).
 * Nhận nội dung câu hỏi, nguyên liệu có sẵn và các món liên quan đã truy hồi; trả về loại câu trả lời, nội dung và thẻ món.
 */
export async function generateCulinaryReply({ content, fridge = {}, allergens = [], strictDiets = [], dishesContext = [], retrievalStatus = 'ok', retrievalNotes = [], chatHistory = [], systemPrompt }) {
  const normKey = normQuickKey(content);

  // 1. Câu hỏi gợi ý nhanh có câu trả lời soạn sẵn (nội dung soạn sẵn không lọc theo dị ứng)
  if (!allergens.length && !strictDiets.length && !fridge?.ingredient_names?.length && !fridge?.custom_ingredients?.length) {
    if (QUICK_REPLIES.get(normKey)) {
      const pre = QUICK_REPLIES.get(normKey);
      const matched = matchDishesFromContext(normKey, dishesContext);
      return {
        type: pre.type,
        content: pre.content,
        dishes: matched.length > 0 ? matched : dishesContext.slice(0, 2),
        tokens: 0,
      };
    }
  }

  // 2. Câu hỏi đã trả lời gần đây (lấy từ bộ nhớ đệm)
  const cacheKey = getCacheKey('guest', content, fridge, `${systemPrompt}|${allergens.map((a) => a.id).join(',')}|${dishesContext.map((d) => d.id).join(',')}|${retrievalStatus}|${retrievalNotes.join('|')}|${chatHistory.map((m) => m.content).join('|')}`);
  const cached = getFromCache(cacheKey);
  if (cached) {
    return cached;
  }

  // 3. Chưa cấu hình khóa API (môi trường thử nghiệm): trả câu trả lời dự phòng
  if (!env.gemini.apiKey) {
    const fallback = fallbackResponse(content, dishesContext, fridge);
    setToCache(cacheKey, fallback);
    return fallback;
  }

  // 4. Tạo câu lệnh gửi mô hình (rút gọn dữ liệu để phản hồi nhanh)
  const prompt = buildGeminiPrompt({ content, fridge, allergens, strictDiets, dishesContext, retrievalStatus, retrievalNotes, chatHistory, systemPrompt });

  // Dịch vụ AI lỗi hoặc quá thời gian chờ thì ném lỗi để API trả 502 AI_SERVICE_ERROR / 504 AI_TIMEOUT (luồng 3a)
  const { rawText, tokenCount } = await callGeminiWithFailover({
    prompt,
    maxOutputTokens: 1200,
    temperature: 0.4,
  });

  const parsed = { ...parseGeminiResponse(rawText, dishesContext), tokens: tokenCount };
  setToCache(cacheKey, parsed);
  return parsed;
}

/**
 * Tạo câu lệnh gửi Gemini ở chế độ khách (chỉ gửi dữ liệu cần thiết để phản hồi nhanh)
 */
/** Quy tắc an toàn gửi kèm câu lệnh khi người dùng có dị ứng (trong hồ sơ hoặc nêu trong câu hỏi). */
function allergyRules(allergens = []) {
  if (!allergens.length) return '';
  return `⚠️ NGƯỜI DÙNG DỊ ỨNG: ${allergens.map((a) => a.name).join('; ')}.
QUY TẮC AN TOÀN DỊ ỨNG (ưu tiên cao nhất):
- Không gợi ý món, nguyên liệu hay gia vị chứa chất gây dị ứng, kể cả dạng chế biến/lên men (mắm tôm, ruốc, nước mắm, dầu hào, nước tương, bơ, sữa đặc…). Không bao giờ khuyên "ăn thử một ít".
- Khi được hỏi có ăn được thực phẩm chế biến từ chất gây dị ứng không: trả lời rõ là KHÔNG NÊN và giải thích.
- Nêu rõ gia vị ẩn cần tránh và cách thay thế (vd dị ứng cá: thay nước mắm bằng muối/nước tương; dị ứng đậu nành: thay nước tương bằng muối/hạt nêm nấm).
- Nhắc kiểm tra nhãn thành phần của sản phẩm đóng gói. Với dị ứng hạt cây hoặc giáp xác, lưu ý nguy cơ dị ứng chéo.
- Món phổ biến thường chứa chất gây dị ứng thì ghi rõ cần bỏ/thay nguyên liệu nào.
`;
}

/** Quy tắc chế độ ăn bắt buộc (chay, thuần chay) – món trong danh sách đã được lọc cứng, mô hình không được tự thêm món khác. */
function dietRules(strictDiets = []) {
  if (!strictDiets?.length) return '';
  return `🌱 CHẾ ĐỘ ĂN BẮT BUỘC: ${strictDiets.map((d) => `${d.name} (${d.promptRule})`).join('; ')}.
- Mọi món, nguyên liệu, nước dùng và gia vị trong câu trả lời phải đúng chế độ này; không gợi ý món mặn rồi bảo "bỏ thịt ra".
- Thiếu món phù hợp trong danh sách thì nói rõ và hướng dẫn món chay tự nấu, không giới thiệu thẻ món ngoài danh sách.
`;
}

const DIFF_VI = { easy: 'dễ', medium: 'trung bình', hard: 'khó' };
const num = (v) => (v == null || v === '' ? undefined : Number(v));

/** Dữ liệu món gửi cho mô hình: số liệu CSDL (dinh dưỡng mỗi khẩu phần, chi phí, khẩu phần) và công thức của món được hỏi. */
function summarizeDish(d) {
  const servings = num(d.servings);
  const cost = num(d.est_cost);
  return {
    id: d.id,
    name: d.name,
    category: d.category || undefined,
    cook_time: d.cook_time_minutes ? `${d.cook_time_minutes} phút` : undefined,
    level: DIFF_VI[d.difficulty] || undefined,
    servings: servings ? `${servings} khẩu phần` : undefined,
    est_cost: cost != null ? `${cost.toLocaleString('vi-VN')} đ cho ${servings || 1} khẩu phần (≈ ${Math.round(cost / (servings || 1)).toLocaleString('vi-VN')} đ/khẩu phần)` : undefined,
    per_serving: d.calories != null || d.protein_g != null ? {
      kcal: num(d.calories), protein_g: num(d.protein_g), carbs_g: num(d.carbs_g), fat_g: num(d.fat_g),
    } : undefined,
    asked: d.asked || undefined,
    recipe: d.recipe || undefined,
  };
}

/** Ghi chú của bước truy hồi (món được hỏi bị loại, điều kiện đã lọc…) gửi kèm câu lệnh. */
function notesBlock(notes = []) {
  return notes.length ? `\nGHI CHÚ CỦA HỆ THỐNG VỀ DANH SÁCH MÓN (bắt buộc tuân theo):\n${notes.map((n) => `- ${n}`).join('\n')}\n` : '';
}

const DATA_RULES = `QUY TẮC SỐ LIỆU:
- Calo, đạm, tinh bột, chất béo (per_serving = mỗi khẩu phần), chi phí, số khẩu phần, thời gian nấu, độ khó, định lượng nguyên liệu và thời gian từng bước phải dùng ĐÚNG số trong dữ liệu món ở trên; không tự ước lượng khoảng khác. Nêu dinh dưỡng thì ghi là "theo dữ liệu hệ thống, ước tính mỗi khẩu phần".
- Món có "recipe": trả lời theo đúng nguyên liệu, định lượng, các bước và thời gian ghi trong recipe (không thêm bước hay thời gian khác).
- Câu hỏi có điều kiện (calo, đạm, tinh bột, chi phí, thời gian, độ khó, loại món): chỉ gợi ý và chỉ điền vào matched_dish_ids các món thỏa điều kiện theo dữ liệu, kèm số liệu của từng món; người dùng nêu số món (vd "1 món canh") thì gợi ý đúng số đó, không nêu thì có đủ món gợi ý 2–4 món.
- Chỉ điền vào matched_dish_ids các món thật sự được nhắc tới trong câu trả lời; câu chào hỏi hoặc câu hỏi về món không có trong danh sách thì để rỗng.
`;

function buildGeminiPrompt({ content, fridge, allergens = [], strictDiets = [], dishesContext, retrievalStatus = 'ok', retrievalNotes = [], chatHistory = [], systemPrompt }) {
  // Lịch sử phiên khách (lưu tạm trong bộ nhớ backend) để hiểu câu hỏi nối tiếp
  const historyText = chatHistory
    .slice(-4)
    .map((m) => `${m.role === 'user' ? 'Khách' : 'Bếp trưởng'}: ${String(m.content).slice(0, 80)}`)
    .join('\n');
  const dishesSummary = dishesContext.map(summarizeDish);

  const fridgeInfo = [];
  if (fridge?.ingredient_names?.length) {
    fridgeInfo.push(`Danh mục: ${fridge.ingredient_names.join(', ')}`);
  }
  if (fridge?.custom_ingredients?.length) {
    fridgeInfo.push(`Tự nhập: ${fridge.custom_ingredients.join(', ')}`);
  }

  return `${systemPrompt || 'Bạn là "Trợ lý ẩm thực" của website gợi ý món ăn Việt Nam.'}
Hãy trả lời câu hỏi nhanh gọn, rõ ràng, gạch đầu dòng súc tích, định dạng Markdown đẹp mắt.
Nếu câu hỏi hoàn toàn KHÔNG liên quan ẩm thực, dinh dưỡng, nấu nướng: từ chối lịch sự và đặt "type":"out_of_scope"; không tự lái câu hỏi ngoài chủ đề sang gợi ý món (vd "thời tiết hôm nay thế nào" là out_of_scope, còn "thời tiết thế này nên ăn món gì" mới là câu hỏi ẩm thực).
${allergyRules(allergens)}${dietRules(strictDiets)}
DANH SÁCH MÓN ĂN HỆ THỐNG PHÙ HỢP (đã loại món chứa nguyên liệu dị ứng và món không hợp chế độ ăn bắt buộc; chỉ được giới thiệu thẻ món trong danh sách này):
${JSON.stringify(dishesSummary)}
${retrievalStatus === 'all_excluded' ? '- Các món trong hệ thống đều chứa chất gây dị ứng hoặc trái chế độ ăn nêu trong câu hỏi nên đã bị loại: thông báo rõ điều này, KHÔNG soạn công thức, KHÔNG nới lỏng dị ứng hay chế độ ăn; chỉ đề xuất điều chỉnh các điều kiện không bắt buộc (thời gian nấu, độ khó, nguyên liệu có sẵn...); matched_dish_ids để rỗng; type="general".\n' : dishesSummary.length === 0 ? '- Hệ thống KHÔNG có món phù hợp: được phép đề xuất công thức tự soạn (vẫn tuân thủ dị ứng và chế độ ăn ở trên), nhưng phải ghi rõ ngay đầu phần công thức là "(Công thức do AI đề xuất, chưa có trong hệ thống)"; matched_dish_ids để rỗng.\n' : ''}${notesBlock(retrievalNotes)}
${DATA_RULES}
NGUYÊN LIỆU TRONG TỦ LẠNH:
${fridgeInfo.length ? fridgeInfo.join('\n') : '(Không có)'}
${historyText ? `\nLỊCH SỬ HỘI THOẠI:\n${historyText}\n` : ''}
QUY TẮC HIỂN THỊ TÊN MÓN ĂN:
- TUYỆT ĐỐI KHÔNG viết mã ID vào câu trả lời, KHÔNG viết liên kết dạng [Tên món](id:...) hay (id:...).
- Chỉ viết tên món bằng chữ in đậm thông thường: ví dụ **Thịt Heo Kho Trứng Cút**, **Canh Ngao Nấu Chua**.
- Điền các mã ID món ăn vào mảng "matched_dish_ids", hệ thống sẽ tự động hiển thị thẻ món ăn riêng biệt.

ĐỊNH DẠNG ĐẦU RA BẮT BUỘC (DUY NHẤT CHUỖI JSON):
{
  "type": "recipe" | "general" | "out_of_scope",
  "content": "Nội dung trả lời súc tích, hấp dẫn bằng markdown",
  "matched_dish_ids": ["uuid-mon-an"]
}

Câu hỏi: "${content.trim()}"`;
}

/**
 * Làm sạch chuỗi hiển thị: Chuyển [Tên món](id:uuid) thành **Tên món** và lọc bỏ (id:uuid)
 * Đồng thời trích xuất các ID món để hệ thống hiển thị thẻ món bên dưới.
 */
function sanitizeDishIdsFromContent(rawContent) {
  if (!rawContent || typeof rawContent !== 'string') {
    return { cleanedContent: rawContent || '', extractedIds: [] };
  }

  const extractedIds = new Set();

  // 1. Trích xuất ID từ [Tên món](id:uuid) hoặc [Tên món](uuid)
  const linkRegex = /\[([^\]]+)\]\((?:id:)?([a-f0-9\-]{8,36}|\d+)\)/gi;
  let match;
  while ((match = linkRegex.exec(rawContent)) !== null) {
    if (match[2]) extractedIds.add(match[2]);
  }

  // 2. Trích xuất ID từ (id: uuid) hoặc [id: uuid]
  const parenRegex = /[\(\[](?:id|ID):\s*([a-f0-9\-]{8,36})[\)\]]/gi;
  while ((match = parenRegex.exec(rawContent)) !== null) {
    if (match[1]) extractedIds.add(match[1]);
  }

  // 3. Làm sạch nội dung: chuyển [Tên món](id:uuid) thành **Tên món**
  let cleaned = rawContent
    .replace(/\[([^\]]+)\]\((?:id:)?(?:[a-f0-9\-]{8,36}|\d+)\)/gi, '**$1**')
    .replace(/\s*[\(\[](?:id|ID):\s*[a-f0-9\-]{8,36}[\)\]]/gi, '')
    .replace(/\s*\(id:[^\)]+\)/gi, '');

  return { cleanedContent: cleaned, extractedIds: Array.from(extractedIds) };
}

/**
 * Đọc kết quả JSON Gemini trả về và gắn thẻ món ăn
 */
function parseGeminiResponse(rawText, dishesContext) {
  const { parsed, cleaned } = readJsonReply(rawText);
  if (!parsed) {
    const isOut = /(không|chưa) liên quan.*ẩm thực|chỉ hỗ trợ.*nấu ăn/i.test(cleaned);
    const { cleanedContent } = sanitizeDishIdsFromContent(cleaned);
    return {
      type: isOut ? 'out_of_scope' : 'general',
      content: cleanedContent,
      dishes: [],
    };
  }

  const type = ['recipe', 'general', 'out_of_scope'].includes(parsed.type)
    ? parsed.type
    : 'general';

  const rawContent = parsed.content || 'Dạ, em rất vui được đồng hành cùng bạn nấu ăn ngon!';
  const { cleanedContent, extractedIds } = sanitizeDishIdsFromContent(rawContent);

  const rawMatched = Array.isArray(parsed.matched_dish_ids) ? parsed.matched_dish_ids : [];
  const allMatchedIds = [...new Set([...rawMatched, ...extractedIds])];
  let dishes = dishesContext.filter((d) => allMatchedIds.includes(d.id));

  // Tự động tìm món ăn trong dishesContext xuất hiện trong nội dung tư vấn để luôn có hình ảnh
  if (dishes.length === 0 && (type === 'recipe' || /(món|thực đơn|gợi ý|nấu|bữa|\*\*)/i.test(cleanedContent))) {
    dishes = matchDishesByNameOrContext(cleanedContent, dishesContext);
  }
  // Câu trả lời từ chối (ngoài chủ đề) không kèm thẻ món
  if (type === 'out_of_scope') dishes = [];

  return {
    type,
    content: cleanedContent,
    dishes,
  };
}

/**
 * Sinh câu trả lời cá nhân hóa cho người dùng đã đăng nhập (mục 4.6).
 */
export async function generatePersonalizedReply({
  content,
  userProfile = {},
  favoriteDishes = [],
  chatHistory = [],
  fridge = {},
  dishesContext = [],
  retrievalStatus = 'ok',
  retrievalNotes = [],
  systemPrompt,
  userId = '',
}) {
  const normKey = normQuickKey(content);

  // 1. Câu hỏi gợi ý nhanh có câu trả lời soạn sẵn (chỉ dùng khi hồ sơ không có ràng buộc nào,
  //    vì nội dung soạn sẵn không lọc theo dị ứng, nguyên liệu không thích hay chế độ ăn)
  const hasConstraints = userProfile?.allergen_groups?.length > 0
    || userProfile?.disliked_ingredients?.length > 0
    || userProfile?.diet_types?.length > 0
    || userProfile?.strict_diets?.length > 0;
  if (!hasConstraints && !fridge?.ingredient_names?.length && !fridge?.custom_ingredients?.length && QUICK_REPLIES.get(normKey)) {
    const pre = QUICK_REPLIES.get(normKey);
    const matched = matchDishesFromContext(normKey, dishesContext);
    return {
      outcome: 'answered',
      content: pre.content,
      dishes: matched.length > 0 ? matched : dishesContext.slice(0, 2),
      tokens: 150,
    };
  }

  // 2. Câu hỏi đã trả lời gần đây (lấy từ bộ nhớ đệm)
  //    Khóa gắn với từng người dùng, toàn bộ hồ sơ, món yêu thích và nội dung lịch sử:
  //    câu trả lời cá nhân hóa không được dùng lại cho người khác hay cho ngữ cảnh hội thoại khác.
  const personalKey = JSON.stringify([
    userId,
    userProfile,
    favoriteDishes.map((f) => f.id),
    chatHistory.map((m) => [m.role, m.content]),
  ]);
  const cacheKey = getCacheKey('user', content, fridge, `${personalKey}|${systemPrompt}|${dishesContext.map((d) => d.id).join(',')}|${retrievalStatus}|${retrievalNotes.join('|')}`);
  const cached = getFromCache(cacheKey);
  if (cached) {
    return cached;
  }

  // 3. Chưa cấu hình khóa API (môi trường thử nghiệm): trả câu trả lời dự phòng
  if (!env.gemini.apiKey) {
    const fallback = fallbackPersonalizedResponse({
      content,
      userProfile,
      favoriteDishes,
      fridge,
      dishesContext,
    });
    setToCache(cacheKey, fallback);
    return fallback;
  }

  const prompt = buildPersonalizedPrompt({
    content,
    userProfile,
    favoriteDishes,
    chatHistory,
    fridge,
    dishesContext,
    retrievalStatus,
    retrievalNotes,
    systemPrompt,
  });

  // Dịch vụ AI lỗi hoặc quá thời gian chờ thì ném lỗi; tin nhắn người dùng vẫn được giữ để gửi lại (luồng 3a)
  const { rawText, tokenCount } = await callGeminiWithFailover({
    prompt,
    maxOutputTokens: 1400,
    temperature: 0.4,
  });

  const parsed = parsePersonalizedResponse(rawText, dishesContext, tokenCount);
  setToCache(cacheKey, parsed);
  return parsed;
}

/** Người dùng chưa khai gì trong hồ sơ khẩu vị (UC chatbot luồng 3a). */
function isProfileEmpty(userProfile = {}) {
  const prefs = userProfile.taste_prefs || {};
  const hasPrefs = Object.entries(prefs).some(([, v]) => (Array.isArray(v) ? v.length > 0 : v !== null && v !== undefined));
  return !hasPrefs
    && !userProfile.diet_types?.length
    && !userProfile.disliked_ingredients?.length
    && !userProfile.calorie_goal
    && userProfile.budget_min == null
    && userProfile.budget_max == null;
}

/** Quy tắc bổ sung theo tình huống: chưa có hồ sơ (3a), không truy hồi được món (4a), món đều bị loại (5a). */
function situationRules({ userProfile, retrievalStatus }) {
  const rules = [];
  if (isProfileEmpty(userProfile)) {
    rules.push('- Người dùng CHƯA thiết lập hồ sơ khẩu vị: dùng thông tin có trong câu hỏi, cuối câu trả lời thêm một câu ngắn mời người dùng thiết lập "Hồ sơ khẩu vị" để nhận gợi ý sát hơn.');
  }
  if (retrievalStatus === 'none') {
    rules.push('- Hệ thống KHÔNG có món nào phù hợp trong cơ sở dữ liệu: được phép đề xuất công thức tự soạn, nhưng phải ghi rõ ngay đầu phần công thức là "(Công thức do AI đề xuất, chưa có trong hệ thống)"; matched_dish_ids để rỗng; outcome="no_match".');
  } else if (retrievalStatus === 'all_excluded') {
    rules.push('- Các món trong hệ thống đều chứa nguyên liệu người dùng kiêng/dị ứng hoặc trái chế độ ăn bắt buộc nên đã bị loại: thông báo rõ điều này, KHÔNG nới lỏng dị ứng, nguyên liệu kiêng hay chế độ chay; chỉ đề xuất điều chỉnh các điều kiện không bắt buộc (thời gian nấu, độ khó, nguyên liệu có sẵn...); matched_dish_ids để rỗng; outcome="no_match".');
  }
  return rules.length ? `\nTÌNH HUỐNG ĐẶC BIỆT:\n${rules.join('\n')}\n` : '';
}

/**
 * Tạo câu lệnh gửi Gemini có kèm hồ sơ khẩu vị của người dùng
 */
function buildPersonalizedPrompt({
  content,
  userProfile,
  favoriteDishes,
  chatHistory,
  fridge,
  dishesContext,
  retrievalStatus = 'ok',
  retrievalNotes = [],
  systemPrompt,
}) {
  const dishesSummary = dishesContext.map(summarizeDish);

  const profileParts = [];
  if (userProfile.diet_types?.length) {
    profileParts.push(`Chế độ: ${userProfile.diet_types.map((d) => d.name).join(', ')}`);
  }
  if (userProfile.allergen_groups?.length) {
    profileParts.push(`⚠️ TUYỆT ĐỐI TRÁNH DỊ ỨNG: ${userProfile.allergen_groups.map((a) => a.name).join(', ')}`);
  }
  if (userProfile.disliked_ingredients?.length) {
    profileParts.push(`⚠️ Nguyên liệu kiêng (dị ứng hoặc không ăn được – TUYỆT ĐỐI TRÁNH, kể cả trong nước chấm, gia vị): ${userProfile.disliked_ingredients.map((i) => i.name).join(', ')}`);
  }
  if (userProfile.calorie_goal) {
    profileParts.push(`Mục tiêu: ~${userProfile.calorie_goal} kcal/ngày`);
  }

  const favList = favoriteDishes.slice(0, 3).map((f) => f.name).join(', ');

  const fridgeParts = [];
  if (fridge?.ingredient_names?.length) {
    fridgeParts.push(`Nguyên liệu có sẵn: ${fridge.ingredient_names.join(', ')}`);
  }
  if (fridge?.custom_ingredients?.length) {
    fridgeParts.push(`Thêm: ${fridge.custom_ingredients.join(', ')}`);
  }

  const historyText = chatHistory
    .slice(-4)
    .map((m) => `${m.role === 'user' ? 'Khách' : 'Bếp trưởng'}: ${m.content.slice(0, 80)}`)
    .join('\n');

  return `${systemPrompt || 'Bạn là "Trợ lý ẩm thực" của website gợi ý món ăn Việt Nam.'}
Đây là người dùng đã đăng nhập, hãy cá nhân hóa theo hồ sơ khẩu vị bên dưới.
Hãy trả lời trực diện, súc tích, giàu chuyên môn ẩm thực bằng Markdown đẹp mắt.

HỒ SƠ KHẨU VỊ:
${profileParts.length ? profileParts.join('\n') : '(Chưa thiết lập)'}
${favList ? `Món yêu thích: ${favList}` : ''}
${fridgeParts.length ? fridgeParts.join('\n') : ''}
${allergyRules(userProfile.allergen_groups)}${dietRules(userProfile.strict_diets)}
MÓN ĂN AN TOÀN TRONG HỆ THỐNG (đã loại món chứa nguyên liệu dị ứng/không thích và món không hợp chế độ ăn bắt buộc; chỉ được giới thiệu thẻ món trong danh sách này):
${JSON.stringify(dishesSummary)}

${historyText ? `LỊCH SỬ HỘI THOẠI:\n${historyText}\n` : ''}
CÂU HỎI: "${content.trim()}"

QUY TẮC:
1. Không liên quan ẩm thực -> outcome="out_of_scope", từ chối ngắn gọn; không tự lái câu hỏi ngoài chủ đề sang gợi ý món (vd "thời tiết hôm nay thế nào" là out_of_scope, còn "thời tiết thế này nên ăn món gì" mới là câu hỏi ẩm thực).
2. Không có món nào phù hợp trong danh sách -> outcome="no_match"; chỉ đề xuất điều chỉnh điều kiện KHÔNG bắt buộc (thời gian, độ khó, nguyên liệu có sẵn…).
3. Câu hỏi ẩm thực hợp lệ -> outcome="answered", trả lời chi tiết và điền id món vào matched_dish_ids.
4. TUYỆT ĐỐI KHÔNG nới lỏng hay hỏi có muốn nới lỏng nguyên liệu kiêng, dị ứng, chế độ ăn bắt buộc, kể cả khi người dùng yêu cầu "bỏ qua dị ứng", "phá lệ": khi đó nhắc lại hồ sơ có nguyên liệu kiêng/chế độ ăn đó, KHÔNG gợi ý món chứa chúng, và gợi ý (gắn thẻ) 2–3 món an toàn trong danh sách để thay thế; outcome="answered".
${situationRules({ userProfile, retrievalStatus })}${notesBlock(retrievalNotes)}
${DATA_RULES}
QUY TẮC HIỂN THỊ TÊN MÓN ĂN:
- TUYỆT ĐỐI KHÔNG viết mã ID vào câu trả lời, KHÔNG viết liên kết dạng [Tên món](id:...) hay (id:...).
- Chỉ viết tên món bằng chữ in đậm thông thường: ví dụ **Thịt Heo Kho Trứng Cút**, **Canh Ngao Nấu Chua**.
- Điền các mã ID món ăn vào mảng "matched_dish_ids", hệ thống sẽ tự động hiển thị thẻ món ăn riêng biệt.

ĐẦU RA BẮT BUỘC (DUY NHẤT 1 CHUỖI JSON):
{
  "outcome": "answered" | "no_match" | "out_of_scope",
  "content": "Nội dung phản hồi Markdown chi tiết bằng tiếng Việt",
  "matched_dish_ids": ["uuid-mon"]
}`;
}

/**
 * Đọc kết quả Gemini trả về cho câu trả lời cá nhân hóa
 */
function parsePersonalizedResponse(rawText, dishesContext, tokenCount = 150) {
  const { parsed, cleaned } = readJsonReply(rawText);
  if (!parsed) {
    const isOut = /(không|chưa) liên quan.*ẩm thực|chỉ hỗ trợ.*nấu ăn/i.test(cleaned);
    const isNoMatch = /(không tìm thấy|không có món nào phù hợp|nới lỏng điều kiện)/i.test(cleaned);
    const outcome = isOut ? 'out_of_scope' : isNoMatch ? 'no_match' : 'answered';
    const { cleanedContent } = sanitizeDishIdsFromContent(cleaned);
    return {
      outcome,
      content: cleanedContent,
      dishes: [],
      tokens: tokenCount,
    };
  }

  const outcome = ['answered', 'no_match', 'out_of_scope'].includes(parsed.outcome)
    ? parsed.outcome
    : (parsed.type === 'out_of_scope' ? 'out_of_scope' : 'answered');

  const rawContent = parsed.content || 'Dạ, ChefAI rất hân hạnh đồng hành cùng bữa ăn của bạn!';
  const { cleanedContent, extractedIds } = sanitizeDishIdsFromContent(rawContent);

  const rawMatched = Array.isArray(parsed.matched_dish_ids) ? parsed.matched_dish_ids : [];
  const allMatchedIds = [...new Set([...rawMatched, ...extractedIds])];
  let dishes = dishesContext.filter((d) => allMatchedIds.includes(d.id));

  // Tự động tìm món ăn trong dishesContext xuất hiện trong nội dung tư vấn để luôn có hình ảnh
  if (dishes.length === 0 && (outcome === 'answered' || /(món|thực đơn|gợi ý|nấu|bữa|\*\*)/i.test(cleanedContent))) {
    dishes = matchDishesByNameOrContext(cleanedContent, dishesContext);
  }
  // Câu trả lời từ chối (ngoài chủ đề) không kèm thẻ món
  if (outcome === 'out_of_scope') dishes = [];

  return {
    outcome,
    content: cleanedContent,
    dishes,
    tokens: tokenCount,
  };
}

/**
 * Khớp món ăn dựa trên từ khóa trong câu hỏi hoặc xuất hiện trong nội dung câu trả lời
 */
/** Tìm các món đã truy hồi có tên chứa từ khóa trong câu hỏi (dùng cho câu trả lời soạn sẵn / dự phòng). */
function matchDishesFromContext(content, dishesContext = []) {
  const c = (content || '').toLowerCase();
  const words = c.split(/\s+/).filter((w) => w.length >= 3);
  return dishesContext.filter((d) => {
    const name = (d.name || '').toLowerCase();
    return words.some((w) => name.includes(w));
  });
}

function matchDishesByNameOrContext(content, dishesContext = []) {
  if (!dishesContext.length) return [];
  const normText = (content || '').toLowerCase();

  // 1. Tìm các món trong danh sách đã truy hồi có tên xuất hiện trong nội dung
  const matched = dishesContext.filter((d) => {
    const name = (d.name || '').toLowerCase().trim();
    if (!name || name.length < 3) return false;
    return normText.includes(name) || name.split(/\s+/).filter((w) => w.length > 2).every((w) => normText.includes(w));
  });

  // Không tự gắn các món đầu danh sách khi câu trả lời không nhắc tên món nào (tránh thẻ món sai: câu chào, món ngoài hệ thống)
  return matched;
}

/**
 * Câu trả lời dự phòng cho chế độ khách khi chưa cấu hình khóa API (môi trường thử nghiệm)
 */
function fallbackResponse(content, dishesContext = [], fridge = {}) {
  const c = (content || '').toLowerCase();
  const isCooking = /(nấu|món|canh|kho|xào|nướng|thịt|cá|rau|trứng|ăn gì|bữa|calo|công thức|tủ lạnh|thực đơn|chay|diet|dinh dưỡng|mẹo|khử|sốt|hải sản|gà|bò)/i.test(c);

  if (!isCooking && c.length > 5) {
    return {
      type: 'out_of_scope',
      content: 'Dạ, ChefAI là trợ lý chuyên sâu về ẩm thực, dinh dưỡng và nấu nướng. Em chỉ có thể hỗ trợ bạn các công thức món ăn ngon, mẹo làm bếp hoặc lên thực đơn hàng ngày thôi ạ! Hôm nay bạn có muốn em gợi ý món ngon nào không?',
      dishes: [],
    };
  }

  const matched = matchDishesFromContext(content, dishesContext);
  const sampleDishes = matched.length > 0 ? matched.slice(0, 3) : dishesContext.slice(0, 2);
  const dishNames = sampleDishes.map((d) => `**${d.name}**`).join(', ');

  let replyText = `Dạ chào bạn! Để giải đáp nhanh cho câu hỏi về **"${content.trim()}"**, ChefAI xin gợi ý cho bạn như sau:\n\n`;

  if (sampleDishes.length > 0) {
    replyText += `🍲 **Món ăn phù hợp hàng đầu:** Bạn có thể tham khảo ${dishNames}.\n`;
    if (sampleDishes[0]?.cook_time_minutes) {
      replyText += `- **Thời gian chế biến:** Khoảng ${sampleDishes[0].cook_time_minutes} phút.\n`;
    }
    replyText += `- **Đặc điểm:** Dễ chế biến tại nhà, hương vị đậm đà thanh mát chuẩn cơm gia đình Việt.\n\n`;
  }

  if (fridge?.ingredient_names?.length || fridge?.custom_ingredients?.length) {
    const allIng = [...(fridge.ingredient_names || []), ...(fridge.custom_ingredients || [])];
    replyText += `💡 **Tận dụng nguyên liệu có sẵn:** Với **${allIng.join(', ')}**, bạn có thể kết hợp sơ chế sạch, nêm nếm gia vị vừa miệng là đã có ngay món ăn hấp dẫn, vừa tiết kiệm vừa đủ chất!\n\n`;
  }

  replyText += `👉 *Mẹo nhỏ đầu bếp:* Khi nấu các món canh hoặc xào, hãy giữ lửa vừa phải và nêm nếm gia vị ở công đoạn cuối để giữ nguyên vẹn vị tươi ngon tự nhiên của nguyên liệu nhé!`;

  return {
    type: 'recipe',
    content: replyText,
    dishes: sampleDishes,
  };
}

/**
 * Câu trả lời dự phòng cho chế độ cá nhân hóa khi chưa cấu hình khóa API (môi trường thử nghiệm)
 */
function fallbackPersonalizedResponse({
  content,
  userProfile = {},
  favoriteDishes = [],
  fridge = {},
  dishesContext = [],
}) {
  const c = (content || '').toLowerCase();
  const isCooking = /(nấu|món|canh|kho|xào|nướng|thịt|cá|rau|trứng|ăn gì|bữa|calo|công thức|tủ lạnh|thực đơn|chay|diet|dinh dưỡng|mẹo|khử|sốt|hải sản|gà|bò)/i.test(c);

  if (!isCooking && c.length > 5) {
    return {
      outcome: 'out_of_scope',
      content: 'Dạ em là trợ lý ẩm thực ChefAI, em chỉ có thể hỗ trợ các câu hỏi liên quan đến ẩm thực, món ăn, dinh dưỡng và gợi ý thực đơn cá nhân hóa thôi ạ. Bạn có muốn tìm gợi ý món ngon cho hôm nay không?',
      dishes: [],
      tokens: 65,
    };
  }

  if (dishesContext.length === 0 && fridge?.ingredient_names?.length) {
    return {
      outcome: 'no_match',
      content: 'Hiện tại hệ thống không tìm thấy món ăn nào vừa khớp hoàn toàn với các nguyên liệu có sẵn mà lại đáp ứng các tiêu chí kiêng kỵ trong hồ sơ của bạn. Bạn có muốn nới lỏng bớt điều kiện hoặc tham khảo thêm các nguyên liệu phổ biến khác không?',
      dishes: [],
      tokens: 85,
    };
  }

  const matched = matchDishesFromContext(content, dishesContext);
  const sampleDishes = matched.length > 0 ? matched.slice(0, 3) : dishesContext.slice(0, 2);
  const dishNames = sampleDishes.map((d) => `**${d.name}**`).join(', ');

  const dietNote = userProfile.diet_types?.length
    ? `theo chế độ **${userProfile.diet_types.map((d) => d.name).join(', ')}** `
    : '';

  const caloNote = userProfile.calorie_goal
    ? ` (phù hợp mục tiêu ~${userProfile.calorie_goal} kcal)`
    : '';

  let replyText = `Dạ chào bạn! Để chuẩn bị bữa ăn ${dietNote}thanh lành và thơm ngon${caloNote}, ChefAI xin gợi ý bạn có thể thưởng thức ${dishNames || 'các món ăn giàu dinh dưỡng trong thư viện'}.\n\n`;

  if (userProfile.allergen_groups?.length) {
    replyText += `🛡️ *Tất cả gợi ý trên đã được hệ thống tự động lọc bỏ hoàn toàn các thành phần liên quan đến: ${userProfile.allergen_groups.map((a) => a.name).join(', ')}.*\n\n`;
  }

  if (fridge?.custom_ingredients?.length || fridge?.ingredient_names?.length) {
    const allIng = [...(fridge.ingredient_names || []), ...(fridge.custom_ingredients || [])];
    replyText += `Với các nguyên liệu bạn đang có sẵn (**${allIng.join(', ')}**), bạn có thể kết hợp chế biến nhanh gọn, vừa tiết kiệm vừa ngon miệng!`;
  } else {
    replyText += `Bạn có thể bấm vào thẻ món ăn bên dưới để xem hướng dẫn từng bước nấu chuẩn vị nhé!`;
  }

  return {
    outcome: 'answered',
    content: replyText,
    dishes: sampleDishes,
    tokens: 120,
  };
}

/**
 * Tạo véc-tơ nhúng cho một đoạn văn bản bằng mô hình Gemini (mặc định gemini-embedding-2, 768 chiều).
 * Trả về véc-tơ, tên mô hình đã dùng và số chiều.
 */
export async function generateEmbedding(text, outputDimensionality = 768) {
  if (!text || typeof text !== 'string' || !text.trim()) {
    throw new AIServiceError('VALIDATION_ERROR', 'Văn bản embedding không được để trống.', 422);
  }

  // Không sinh véc-tơ giả: véc-tơ ngẫu nhiên làm sai lệch truy hồi và gợi ý
  if (!env.gemini.apiKey) {
    throw new AIServiceError('AI_SERVICE_ERROR', 'Chưa cấu hình GEMINI_API_KEY nên không tạo được embedding.', 502);
  }

  const configured = env.gemini.embeddingModel || 'gemini-embedding-2';
  // Các model embedding thực tế được hỗ trợ bởi API Gemini v1beta:
  // Loại bỏ text-embedding-004 vì trả về 404 trên endpoint này
  const candidateModels = [
    configured,
    'gemini-embedding-2',
    'gemini-embedding-001',
    'gemini-embedding-2-preview',
  ].filter((m, i, arr) => Boolean(m) && arr.indexOf(m) === i);

  let lastError = null;

  for (const targetModel of candidateModels) {
    const maxRetries = 2;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${targetModel}:embedContent`;
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 12000);

      try {
        const response = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': env.gemini.apiKey,
          },
          signal: controller.signal,
          body: JSON.stringify({
            model: `models/${targetModel}`,
            content: {
              parts: [{ text: text.trim().slice(0, 4000) }],
            },
            outputDimensionality,
          }),
        });

        clearTimeout(timeoutId);

        // Xử lý 429 (vượt rate-limit quota) hoặc 503 (quá tải)
        if (response.status === 429 || response.status === 503) {
          const errText = await response.text();
          console.warn(`[Embedding Engine] Model ${targetModel} bận (status ${response.status}, lần ${attempt + 1}/${maxRetries + 1}): ${errText.slice(0, 100)}`);
          lastError = new AIServiceError('AI_SERVICE_ERROR', `Model ${targetModel} đang bận (status ${response.status})`, 502);

          if (attempt < maxRetries) {
            // Chờ lũy thừa (2s, 4s) trước khi thử lại
            await new Promise((r) => setTimeout(r, (attempt + 1) * 2000));
            continue;
          }
          // Đã hết số lần thử lại cho model này, thử model kế tiếp
          break;
        }

        if (!response.ok) {
          const errText = await response.text();
          console.warn(`[Embedding Engine] Model ${targetModel} trả về lỗi ${response.status}: ${errText.slice(0, 100)}`);
          lastError = new AIServiceError('AI_SERVICE_ERROR', `Lỗi model ${targetModel}: ${response.status}`, 502);
          // Lỗi khác (như 404, 400) không thử lại model này nữa
          break;
        }

        const data = await response.json();
        const values = data.embedding?.values;

        if (Array.isArray(values) && values.length > 0) {
          return {
            embedding: values,
            model: targetModel,
            dimensions: values.length,
          };
        }
      } catch (err) {
        clearTimeout(timeoutId);
        lastError = err;
        if (attempt < maxRetries) {
          await new Promise((r) => setTimeout(r, 1000));
          continue;
        }
        break;
      }
    }
  }

  throw lastError?.name === 'AIServiceError'
    ? lastError
    : new AIServiceError('AI_SERVICE_ERROR', `Không tạo được embedding: ${lastError?.message || 'lỗi không xác định'}`, 502);
}

export { AIServiceError, readJsonReply };

