# EduCheck AI — самотестирование студентов

Веб-приложение **Node.js + Express**: проверка ответов через [OpenRouter](https://openrouter.ai) (совместимый с OpenAI API). Фронтенд — статические файлы в `public/`.

## Возможности

- **Три режима вопросов:** фото листа с вопросами, текст вопросов (по строкам), генерация вопросов по теме ИИ.
- **Оценка ответов:** балл 1–5, эталонный ответ, замечания, уточняющие вопросы; повторная проверка ответа на уточнение.
- **История** в `localStorage`: список проверок, график среднего балла по времени.
- **Экспорт:** копирование текстового отчёта и скачивание JSON результата в браузере.
- **Ограничение частоты** запросов к API (защита ключа при выложенном сервисе).

## Требования

- Node.js 18+ (LTS).
- Ключ [OpenRouter API](https://openrouter.ai/keys).

## Установка и запуск

```bash
npm install
npm start
```

Приложение: `http://localhost:3000` (порт задаётся `PORT`).

### Тесты (логика нормализации ответа модели)

```bash
npm test
```

## Переменные окружения

См. `.env.example`. Минимально нужен **`OPENROUTER_API_KEY`**.

| Переменная | Назначение |
|------------|------------|
| `PORT` | Порт сервера (по умолчанию 3000). |
| `OPENROUTER_API_KEY` | Ключ OpenRouter (или дубликат в `OPENAI_API_KEY` на хостинге). |
| `OPENROUTER_MODEL` / `OPENROUTER_MODEL_FALLBACK` | Цепочка моделей при ошибке 400/404 у первой. |
| `OPENROUTER_TIMEOUT_MS` | Таймаут HTTP к OpenRouter (по умолчанию 180000 мс). |
| `OPENROUTER_REFERER` / `OPENROUTER_APP_TITLE` | Заголовки для OpenRouter. |
| `RATE_LIMIT_MAX_PER_15MIN` | Лимит запросов к `/api/*` с одного IP за 15 минут (по умолчанию 60). Запросы к `GET /api/health` не считаются. |
| `TRUST_PROXY` | Установите `1` за reverse-proxy (Render и т.п.), чтобы лимит видел реальный IP. |

На **Render**: задайте секреты в **Environment**, не коммитьте `.env`.

## API

Все пути ниже — относительно корня сайта; ответы об ошибках: `{ "error": "..." }`, часто с полем `details`.

### `GET /api/health`

Проверка живости и аптайм. Удобно для внешних пингов (меньше «холодного старта» на бесплатном Render). **Не входит** в жёсткий rate limit по умолчанию.

### `POST /api/generate-topic-questions`

`Content-Type: application/json`

```json
{ "topic": "Название темы" }
```

Ответ: `{ "topic": "...", "questions": ["...", "..."] }`.

### `POST /api/check-topic`

`Content-Type: application/json`

```json
{
  "topic": "Тема",
  "questions": ["вопрос 1", "вопрос 2"],
  "answers": "ответ 1\nответ 2"
}
```

Ответ: `{ "results": [ { "question", "correctAnswer", "missed", "grade", "gradeComment", "followUpQuestions" } ] }`.

### `POST /api/check`

`multipart/form-data`

- `answers` (обязательно) — ответы студента.
- Либо `questionsText` — вопросы текстом (удобно **по одному вопросу на строку** и ответы **по строкам в том же порядке**),
- либо `image` — файл изображения (до 5 МБ), тип `image/*`.

Успешный ответ — тот же формат `results`, что выше.

### `POST /api/follow-up-check`

`Content-Type: application/json`

```json
{
  "question": "...",
  "correctAnswer": "...",
  "followUpQuestion": "...",
  "followUpAnswer": "...",
  "currentGrade": 3
}
```

Ответ: `{ "isCorrect", "feedback", "gradeDelta", "newGrade" }`.

### Коды ответа

- `400` — ошибка валидации входных данных.
- `429` — лимит OpenRouter или срабатывание **rate limit** приложения.
- `502` — модель вернула неподходящий или пустой JSON.
- `500` — внутренняя ошибка или отсутствует ключ API.

## Структура проекта

```
├── server.js              # Express, маршруты API, статика
├── services/openrouter.js # Клиент OpenRouter, промпты, нормализация, подстройка оценок
├── public/                # index.html, script.js, style.css
└── tests/                 # node:test — разбор JSON и подстройка оценок
```

## Ограничения

- История и текущий результат хранятся **только в браузере** (`localStorage`).
- Качество оценок зависит от выбранной модели и очереди OpenRouter (особенно `:free`).
- Для развёрнутых вопросов при ответах «да/нет» без содержания сервер может принудительно выставить минимальный балл (см. логику в `applyAnswerQualityFloor` при совпадении числа строк вопросов и ответов).
