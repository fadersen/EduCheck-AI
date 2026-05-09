const OpenAI = require("openai");

/** Ключ OpenRouter; OPENAI_API_KEY — совместимость с провайдерами вроде Render (можно задать то же значение). */
const OPENROUTER_API_KEY =
  process.env.OPENROUTER_API_KEY || process.env.OPENAI_API_KEY || "";

const MODEL_CANDIDATES = [
  process.env.OPENROUTER_MODEL || "google/gemini-flash-1.5",
  /** Резерв полегче 90B — меньше очередь на free; для фото нужна vision-модель. */
  process.env.OPENROUTER_MODEL_FALLBACK || "meta-llama/llama-3.2-11b-vision-instruct:free",
].filter(Boolean);

/** Таймаут HTTP к OpenRouter (мс). Длинные ответы и очередь free-моделей учитывайте при настройке. */
const OPENROUTER_TIMEOUT_MS = (() => {
  const raw = Number(process.env.OPENROUTER_TIMEOUT_MS);
  const ms = Number.isFinite(raw) && raw > 0 ? raw : 180000;
  return Math.min(Math.max(ms, 45000), 600000);
})();

/** Ограничить длину ответа модели (ускоряет и удешевляет; при обрезке JSON может сломаться — подберите под задачу). */
function optionalMaxTokens() {
  const raw = Number(process.env.OPENROUTER_MAX_TOKENS);
  if (!Number.isFinite(raw) || raw <= 0) return undefined;
  return Math.min(Math.floor(raw), 32000);
}

const SYSTEM_PROMPT = [
  "Ты — строгий преподаватель-эксперт. Даны вопросы и ответы студента.",
  "Для каждого вопроса в JSON укажи: question (формулировка), correctAnswer (эталонный развёрнутый ответ), missed (что упущено или неверно), grade (1–5), gradeComment (обоснование), followUpQuestions (массив из 1–2 строк если grade < 5, иначе []).",
  "",
  "ШКАЛА grade — не завышай из вежливости:",
  "• 1 — ответ пустой, бессмыслица, не по теме; или только «да», «нет», «не знаю», смайл/одно слово без содержания, когда по смыслу вопроса нужны число, факт, объяснение, перечисление или развёрнутый ответ;",
  "• 2 — есть попытка ответить, но по сути почти всё неверно или содержание почти отсутствует;",
  "• 3 — частично верно, заметные пробелы;",
  "• 4 — в основном верно, есть недочёты;",
  "• 5 — содержание полностью соответствует вопросу.",
  "",
  "Если вопрос требует конкретики (например «сколько…», «почему…», «опишите…», «в чём состоит…»), а студент не даёт этой конкретики — в том числе подставляет «да» или «нет» вместо нужного факта или числа — выставь grade = 1.",
  "Допустимы высокие оценки только при осмысленном содержании. Уклонение от ответа при развёрнутом вопросе = минимальная оценка.",
  "",
  'Верни строго валидный JSON: {"results":[{"question","correctAnswer","missed","grade","gradeComment","followUpQuestions"}]}',
].join("\n");

const USER_ORDER_REMINDER =
  "Сопоставляй вопросы и ответы студента строго по порядку (первая строка ответов — к первому вопросу и т.д.). Соблюдай шкалу из системного сообщения.";

let cachedClient = null;

function getOpenRouterClient() {
  if (!OPENROUTER_API_KEY) {
    throw new Error(
      "Не задан ключ OpenRouter. Укажите OPENROUTER_API_KEY в переменных окружения (на Render: Dashboard → сервис → Environment).",
    );
  }
  if (!cachedClient) {
    cachedClient = new OpenAI({
      apiKey: OPENROUTER_API_KEY,
      baseURL: "https://openrouter.ai/api/v1",
      timeout: OPENROUTER_TIMEOUT_MS,
      defaultHeaders: {
        "HTTP-Referer": process.env.OPENROUTER_REFERER || "http://localhost:3000",
        "X-Title": process.env.OPENROUTER_APP_TITLE || "EduCheck AI",
      },
    });
  }
  return cachedClient;
}

function isModelFallbackError(error) {
  const status = Number(error?.status);
  return status === 400 || status === 404;
}

function safeParseModelJson(rawText) {
  if (!rawText) return null;
  try {
    return JSON.parse(rawText);
  } catch (_error) {
    const cleaned = String(rawText).replace(/```json|```/gi, "").trim();
    const match = cleaned.match(/\{[\s\S]*\}/);
    if (!match) return null;
    try {
      return JSON.parse(match[0]);
    } catch (_nestedError) {
      return null;
    }
  }
}

function toStringValue(value) {
  if (value === null || value === undefined) return "";
  return String(value).trim();
}

function normalizeFollowUps(value) {
  if (Array.isArray(value)) {
    return value.map((item) => toStringValue(item)).filter(Boolean);
  }
  const text = toStringValue(value);
  return text ? [text] : [];
}

function normalizeResultItem(item, index) {
  const scoreSource = Number(item?.grade ?? item?.score ?? 0);
  const safeScore = Number.isFinite(scoreSource) ? Math.min(5, Math.max(1, scoreSource)) : 1;
  const grade = Math.round(safeScore * 10) / 10;
  const followUpQuestions =
    grade >= 5 ? [] : normalizeFollowUps(item?.followUpQuestions || item?.clarifyingQuestions);

  return {
    question: toStringValue(item?.question) || `Вопрос ${index + 1}`,
    correctAnswer: toStringValue(item?.correctAnswer || item?.idealAnswer),
    missed: toStringValue(item?.missed || item?.missingTopics || item?.notCovered),
    grade,
    gradeComment: toStringValue(item?.gradeComment || item?.comment || item?.feedback),
    followUpQuestions,
  };
}

function normalizeModelPayload(payload) {
  const sourceResults = Array.isArray(payload?.results)
    ? payload.results
    : Array.isArray(payload?.questions)
      ? payload.questions
      : Array.isArray(payload)
        ? payload
        : [];

  return {
    results: sourceResults.map((item, index) => normalizeResultItem(item, index)),
  };
}

function splitNonEmptyLines(text) {
  return String(text || "")
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Вопрос по смыслу требует содержательного ответа, а не только да/нет. */
function expectsSubstantiveStudentAnswer(question) {
  const q = String(question || "").trim().toLowerCase();
  if (!q) return false;
  if (/верно ли|правда ли|да или нет|так ли это|согласен ли|согласны ли/i.test(q)) return false;
  if (/^(вы\s+)?(готовы|согласны)\b/i.test(q) && q.length < 55) return false;
  if (
    /сколько|на сколько|число|почему|зачем|объясни|опиши|раскрой|перечисли|рассмотрите|охарактеризуйте|в\s+чём\s+состоит|какие\s+(основные|факторы)|что\s+такое|назовите|приведите\s+примеры/i.test(
      q,
    )
  ) {
    return true;
  }
  return q.length >= 38;
}

/** Ответ не несёт содержания (заглушка). Числа вроде «10» не считаются тривиальными. */
function isTrivialNonAnswer(answer) {
  const a = String(answer ?? "").trim();
  if (!a) return true;
  const lower = a.toLowerCase();
  if (/^(да|нет|не\s*знаю|неизвестно|хз|ладно|[+\-]|ок|okay|ok|yes|no)\.?$/i.test(lower)) return true;
  if (/^[+-]$/.test(a)) return true;
  if (lower.length <= 2 && !/\d/.test(lower)) return true;
  return false;
}

/**
 * Если число строк вопросов совпадает с числом результатов модели и по позиции ответ — заглушка при ожидании содержания, выставляет grade = 1.
 * Не применяется к режиму «только фото» без выровненных строк вопросов в теле запроса.
 */
function applyAnswerQualityFloor(normalized, options = {}) {
  const results = normalized?.results;
  if (!Array.isArray(results) || results.length === 0) return normalized;

  let questionLines = options.questionLines;
  if (!Array.isArray(questionLines) || questionLines.length === 0) {
    questionLines = splitNonEmptyLines(options.questionsText || "");
  }
  if (!questionLines.length || questionLines.length !== results.length) return normalized;

  const rawAnswers = String(options.answers ?? "");
  let answerLines = rawAnswers.split(/\r?\n/).map((s) => s.trim());
  while (answerLines.length < questionLines.length) answerLines.push("");
  answerLines = answerLines.slice(0, questionLines.length);

  for (let i = 0; i < results.length; i++) {
    const q = questionLines[i];
    const a = answerLines[i];
    if (!expectsSubstantiveStudentAnswer(q)) continue;
    if (!isTrivialNonAnswer(a)) continue;

    results[i].grade = 1;
    const note =
      " Ответ не содержит требуемого содержания (ожидалось число, объяснение или развёрнутая формулировка; ответы вида «да»/«нет»/пусто здесь не засчитываются).";
    const prev = String(results[i].gradeComment || "").trim();
    results[i].gradeComment = prev ? `${prev}${note}` : note.trim();

    const missedPrev = String(results[i].missed || "").trim();
    if (!missedPrev || missedPrev === "Нет замечаний.") {
      results[i].missed =
        "Ответ не отвечает на суть вопроса или не содержит ожидаемого содержания при данном типе задания.";
    }
  }

  return normalized;
}

function buildMessages({ answers, questionsText, imageFile }) {
  const basePrompt = `${USER_ORDER_REMINDER}\nПроанализируй вопросы и ответы студента. Верни только JSON строго в требуемом формате без пояснений.`;

  const userContent = imageFile
    ? [
        { type: "text", text: `${basePrompt}\n\nОтветы студента:\n${answers}` },
        {
          type: "image_url",
          image_url: {
            url: `data:${imageFile.mimetype};base64,${imageFile.buffer.toString("base64")}`,
          },
        },
      ]
    : [
        {
          type: "text",
          text: `${basePrompt}\n\nВопросы:\n${questionsText}\n\nОтветы студента:\n${answers}`,
        },
      ];

  return [
    { role: "system", content: SYSTEM_PROMPT },
    { role: "user", content: userContent },
  ];
}

/** Та же цепочка моделей OpenRouter, что для /api/check и /api/check-topic */
async function requestWithFallback(messages, options = {}) {
  const client = getOpenRouterClient();
  const temperature = typeof options.temperature === "number" ? options.temperature : 0.3;
  const useJsonObject = options.skipResponseFormat !== true;
  const maxTokens = optionalMaxTokens();
  let lastError;
  for (const model of MODEL_CANDIDATES) {
    const t0 = Date.now();
    try {
      const payload = {
        model,
        messages,
        temperature,
      };
      if (useJsonObject) {
        payload.response_format = { type: "json_object" };
      }
      if (maxTokens !== undefined) {
        payload.max_tokens = maxTokens;
      }
      const completion = await client.chat.completions.create(payload);
      const ms = Date.now() - t0;
      console.log(`[OpenRouter] OK model=${model} ${ms}ms`);
      return completion.choices[0]?.message?.content || "";
    } catch (error) {
      lastError = error;
      const ms = Date.now() - t0;
      console.warn(`[OpenRouter] model=${model} failed after ${ms}ms:`, error.message || error);
      if (!isModelFallbackError(error)) {
        throw error;
      }
      const next = MODEL_CANDIDATES[MODEL_CANDIDATES.indexOf(model) + 1];
      if (next) console.warn(`[OpenRouter] Fallback → ${next}`);
    }
  }
  throw lastError || new Error("Не удалось подобрать доступную модель OpenRouter.");
}

const TOPIC_GENERATION_PROMPT =
  'Ты методист. По названию учебной темы придумай ровно 5 проверочных вопросов для самопроверки студента (краткие формулировки, без нумерации в тексте вопроса). Вопросы должны покрывать тему с разных сторон (определения, применение, сравнение). Верни только JSON: {"questions":["вопрос1","вопрос2","вопрос3","вопрос4","вопрос5"]}';

function buildTopicGenerationMessages(topic) {
  return [
    { role: "system", content: TOPIC_GENERATION_PROMPT },
    {
      role: "user",
      content: `Учебная тема: "${topic}". Сгенерируй 5 вопросов для самопроверки по этой теме.`,
    },
  ];
}

function normalizeGeneratedQuestions(parsed) {
  if (!parsed || typeof parsed !== "object") return [];
  let raw = parsed.questions;
  if (!Array.isArray(raw) && Array.isArray(parsed.items)) raw = parsed.items;
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw) {
    const q = typeof item === "string" ? item.trim() : toStringValue(item?.question || item?.text || item);
    if (q) out.push(q);
  }
  return out.slice(0, 8);
}

function buildTopicGradeMessages(topic, questions, answers) {
  const numbered = questions.map((q, i) => `${i + 1}. ${q}`).join("\n");
  const basePrompt = `${USER_ORDER_REMINDER}\nНиже тема, список вопросов для самопроверки и ответы студента по каждому пункту. Проанализируй каждый вопрос отдельно. Верни только JSON строго в требуемом формате без пояснений.`;
  const userText = `${basePrompt}\n\nТема: ${topic}\n\nВопросы:\n${numbered}\n\nОтветы студента (в том же порядке, можно с номерами):\n${answers}`;
  return [
    { role: "system", content: SYSTEM_PROMPT },
    { role: "user", content: userText },
  ];
}

module.exports = {
  OPENROUTER_API_KEY,
  MODEL_CANDIDATES,
  safeParseModelJson,
  normalizeModelPayload,
  applyAnswerQualityFloor,
  normalizeGeneratedQuestions,
  buildMessages,
  buildTopicGenerationMessages,
  buildTopicGradeMessages,
  requestWithFallback,
};
