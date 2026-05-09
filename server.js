require("dotenv").config();

const express = require("express");
const cors = require("cors");
const path = require("path");
const multer = require("multer");
const rateLimit = require("express-rate-limit");
const {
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
} = require("./services/openrouter");

const app = express();
const PORT = process.env.PORT || 3000;

if (process.env.NODE_ENV === "production" || process.env.TRUST_PROXY === "1") {
  app.set("trust proxy", 1);
}

const rateLimitWindowMs = 15 * 60 * 1000;
const rateLimitMax = Math.max(
  5,
  Number.parseInt(process.env.RATE_LIMIT_MAX_PER_15MIN || "60", 10) || 60,
);
const apiLimiter = rateLimit({
  windowMs: rateLimitWindowMs,
  max: rateLimitMax,
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => req.method === "GET" && req.path === "/health",
  message: {
    error:
      "Слишком много запросов с этого адреса. Подождите несколько минут или попробуйте позже.",
  },
});

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    if (!file.mimetype || !file.mimetype.startsWith("image/")) {
      return cb(new Error("Можно загружать только изображения."));
    }
    return cb(null, true);
  },
});

app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use("/api", apiLimiter);

/** Лёгкий endpoint для пингов (UptimeRobot и т.п.) — уменьшает «холодный старт» на бесплатном Render. */
app.get("/api/health", (_req, res) => {
  res.json({ ok: true, uptimeSec: Math.round(process.uptime()) });
});

app.post("/api/generate-topic-questions", async (req, res) => {
  if (!OPENROUTER_API_KEY) {
    return res.status(500).json({
      error:
        "Не задан OPENROUTER_API_KEY. Добавьте ключ в .env локально или в Environment на Render / другом хостинге.",
    });
  }

  const topic = String(req.body.topic || "").trim();
  if (!topic || topic.length < 2) {
    return res.status(400).json({ error: "Укажите название темы (минимум 2 символа)." });
  }
  if (topic.length > 500) {
    return res.status(400).json({ error: "Название темы слишком длинное." });
  }

  try {
    const messages = buildTopicGenerationMessages(topic);
    /* Тот же клиент OpenRouter и та же цепочка MODEL_CANDIDATES / requestWithFallback, что для проверки ответов */
    console.log(`[OpenRouter] Генерация вопросов по теме (модели: ${MODEL_CANDIDATES.join(" → ")})`);

    let raw = await requestWithFallback(messages, { temperature: 0.3 });
    let parsed = safeParseModelJson(raw);
    let questions = normalizeGeneratedQuestions(parsed);

    if (questions.length === 0 && raw && String(raw).trim()) {
      raw = await requestWithFallback(messages, { temperature: 0.3, skipResponseFormat: true });
      parsed = safeParseModelJson(raw);
      questions = normalizeGeneratedQuestions(parsed);
    }

    if (questions.length === 0) {
      return res.status(502).json({ error: "Не удалось сгенерировать вопросы. Попробуйте ещё раз." });
    }

    return res.json({ topic, questions });
  } catch (error) {
    console.error("Topic generation failed:", error);
    if (Number(error.status) === 429) {
      return res.status(429).json({ error: "Превышен лимит API. Попробуйте позже." });
    }
    return res.status(500).json({
      error: "Не удалось сгенерировать вопросы по теме.",
      details: error.message,
    });
  }
});

app.post("/api/check-topic", async (req, res) => {
  if (!OPENROUTER_API_KEY) {
    return res.status(500).json({
      error:
        "Не задан OPENROUTER_API_KEY. Добавьте ключ в .env локально или в Environment на Render / другом хостинге.",
    });
  }

  const topic = String(req.body.topic || "").trim();
  const answers = String(req.body.answers || "").trim();
  const questions = Array.isArray(req.body.questions) ? req.body.questions : [];

  if (!topic) {
    return res.status(400).json({ error: "Укажите тему." });
  }
  if (!answers) {
    return res.status(400).json({ error: "Введите ответы на вопросы." });
  }
  const cleanQuestions = questions
    .map((q) => String(q || "").trim())
    .filter(Boolean);
  if (cleanQuestions.length === 0) {
    return res.status(400).json({ error: "Сначала сгенерируйте вопросы по теме." });
  }

  try {
    const messages = buildTopicGradeMessages(topic, cleanQuestions, answers);
    const raw = await requestWithFallback(messages, { temperature: 0.2 });
    const parsed = safeParseModelJson(raw);

    if (!parsed) {
      return res.status(502).json({ error: "Модель вернула неожиданный формат ответа." });
    }

    const normalized = normalizeModelPayload(parsed);
    applyAnswerQualityFloor(normalized, { questionLines: cleanQuestions, answers });
    if (!Array.isArray(normalized.results) || normalized.results.length === 0) {
      return res.status(502).json({ error: "Модель вернула пустой результат." });
    }
    return res.json(normalized);
  } catch (error) {
    console.error("Topic check failed:", error);
    if (Number(error.status) === 429) {
      return res.status(429).json({
        error: "Превышен лимит API. Попробуйте позже или смените модель.",
      });
    }
    return res.status(500).json({ error: "Не удалось выполнить проверку.", details: error.message });
  }
});

app.post("/api/check", (req, res) => {
  upload.single("image")(req, res, async (uploadError) => {
    if (uploadError) {
      if (uploadError instanceof multer.MulterError && uploadError.code === "LIMIT_FILE_SIZE") {
        return res.status(400).json({ error: "Размер изображения не должен превышать 5 МБ." });
      }
      return res.status(400).json({ error: uploadError.message || "Ошибка при загрузке файла." });
    }

    if (!OPENROUTER_API_KEY) {
      return res.status(500).json({
      error:
        "Не задан OPENROUTER_API_KEY. Добавьте ключ в .env локально или в Environment на Render / другом хостинге.",
    });
    }

    const answers = (req.body.answers || "").trim();
    const questionsText = (req.body.questionsText || "").trim();
    const imageFile = req.file;

    if (!answers) {
      return res.status(400).json({ error: "Введите ответы студента." });
    }
    if (!imageFile && !questionsText) {
      return res.status(400).json({
        error: "Передайте либо изображение, либо текст вопросов.",
      });
    }

    try {
      const messages = buildMessages({ answers, questionsText, imageFile });
      const raw = await requestWithFallback(messages, { temperature: 0.2 });
      const parsed = safeParseModelJson(raw);

      if (!parsed) {
        return res.status(502).json({ error: "Модель вернула неожиданный формат ответа." });
      }

      const normalized = normalizeModelPayload(parsed);
      applyAnswerQualityFloor(normalized, { questionsText, answers });
      if (!Array.isArray(normalized.results) || normalized.results.length === 0) {
        return res.status(502).json({ error: "Модель вернула пустой результат." });
      }
      return res.json(normalized);
    } catch (error) {
      console.error("LLM request failed:", error);
      if (Number(error.status) === 429) {
        return res.status(429).json({
          error: "Превышен лимит API. Попробуйте позже или смените модель.",
        });
      }
      return res.status(500).json({ error: "Не удалось выполнить проверку.", details: error.message });
    }
  });
});

app.post("/api/follow-up-check", async (req, res) => {
  if (!OPENROUTER_API_KEY) {
    return res.status(500).json({
      error:
        "Не задан OPENROUTER_API_KEY. Добавьте ключ в .env локально или в Environment на Render / другом хостинге.",
    });
  }

  const question = (req.body.question || "").trim();
  const correctAnswer = (req.body.correctAnswer || "").trim();
  const followUpQuestion = (req.body.followUpQuestion || "").trim();
  const followUpAnswer = (req.body.followUpAnswer || "").trim();
  const currentGradeRaw = Number(req.body.currentGrade);
  const currentGrade = Number.isFinite(currentGradeRaw)
    ? Math.min(5, Math.max(1, currentGradeRaw))
    : 1;

  if (!question || !correctAnswer || !followUpQuestion) {
    return res.status(400).json({
      error: "Передайте question, correctAnswer и followUpQuestion.",
    });
  }

  if (!followUpAnswer) {
    return res.status(400).json({ error: "Введите ответ на уточняющий вопрос." });
  }

  const systemPrompt =
    'Ты преподаватель. Оцени ответ студента на уточняющий вопрос по теме. Верни только валидный JSON формата {"isCorrect":boolean,"feedback":string}.';

  const userPrompt = [
    `Основной вопрос: ${question}`,
    `Эталонный правильный ответ: ${correctAnswer}`,
    `Уточняющий вопрос: ${followUpQuestion}`,
    `Ответ студента: ${followUpAnswer}`,
    "Считай ответ корректным, если он по существу верен и не противоречит теме.",
  ].join("\n\n");

  try {
    const raw = await requestWithFallback([
      { role: "system", content: systemPrompt },
      { role: "user", content: userPrompt },
    ]);
    const parsed = safeParseModelJson(raw);

    if (!parsed || typeof parsed.isCorrect !== "boolean") {
      return res.status(502).json({ error: "Модель вернула неожиданный формат ответа." });
    }

    const gradeDelta = parsed.isCorrect ? 0.5 : 0;
    const newGrade = Math.min(5, Math.round((currentGrade + gradeDelta) * 10) / 10);

    return res.json({
      isCorrect: parsed.isCorrect,
      feedback: String(parsed.feedback || "").trim() || "Комментарий не предоставлен.",
      gradeDelta,
      newGrade,
    });
  } catch (error) {
    console.error("Follow-up request failed:", error);
    if (Number(error.status) === 429) {
      return res.status(429).json({
        error: "Превышен лимит API. Попробуйте позже.",
      });
    }
    return res.status(500).json({
      error: "Не удалось проверить ответ на уточняющий вопрос.",
      details: error.message,
    });
  }
});

app.use(express.static(path.join(__dirname, "public")));

app.use((error, _req, res, _next) => {
  console.error("Unhandled server error:", error);
  return res.status(500).json({ error: "Внутренняя ошибка сервера." });
});

app.listen(PORT, () => {
  console.log(`Server started on http://localhost:${PORT}`);
});