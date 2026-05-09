const OpenAI = require("openai");

const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY;
const MODEL_CANDIDATES = [
  process.env.OPENROUTER_MODEL || "google/gemini-flash-1.5",
  process.env.OPENROUTER_MODEL_FALLBACK || "meta-llama/llama-3.2-90b-vision-instruct:free",
].filter(Boolean);

const SYSTEM_PROMPT =
  'Ты — преподаватель-эксперт. Тебе даны вопросы и ответы студента. Для каждого вопроса: 1) Дай подробный правильный ответ. 2) Укажи, что студент упустил или написал неверно. 3) Поставь оценку от 1 до 5 с обоснованием. 4) Если оценка меньше 5, задай 1-2 уточняющих вопроса по теме; если оценка равна 5, уточняющих вопросов не нужно — верни followUpQuestions как пустой массив []. Верни строго валидный JSON: {"results":[{"question","correctAnswer","missed","grade","gradeComment","followUpQuestions"}]}';

const client = new OpenAI({
  apiKey: OPENROUTER_API_KEY,
  baseURL: "https://openrouter.ai/api/v1",
  defaultHeaders: {
    "HTTP-Referer": process.env.OPENROUTER_REFERER || "http://localhost:3000",
    "X-Title": process.env.OPENROUTER_APP_TITLE || "EduCheck AI",
  },
});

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

function buildMessages({ answers, questionsText, imageFile }) {
  const basePrompt =
    "Проанализируй вопросы и ответы студента. Верни только JSON строго в требуемом формате без пояснений.";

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
  const temperature = typeof options.temperature === "number" ? options.temperature : 0.3;
  const useJsonObject = options.skipResponseFormat !== true;
  let lastError;
  for (const model of MODEL_CANDIDATES) {
    try {
      const payload = {
        model,
        messages,
        temperature,
      };
      if (useJsonObject) {
        payload.response_format = { type: "json_object" };
      }
      const completion = await client.chat.completions.create(payload);
      return completion.choices[0]?.message?.content || "";
    } catch (error) {
      lastError = error;
      if (!isModelFallbackError(error)) {
        throw error;
      }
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
  const basePrompt =
    "Ниже тема, список вопросов для самопроверки и ответы студента по каждому пункту. Проанализируй каждый вопрос отдельно. Верни только JSON строго в требуемом формате без пояснений.";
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
  normalizeGeneratedQuestions,
  buildMessages,
  buildTopicGenerationMessages,
  buildTopicGradeMessages,
  requestWithFallback,
};
