# Самотестирование студентов

Веб-приложение на Node.js + Express для проверки ответов студента через OpenRouter.

## Возможности

- Три режима ввода вопросов:
  - загрузка изображения с вопросами;
  - ввод вопросов текстом.
  - ввод темы, затем ответ на всплывающие вопросы.
- Ввод ответов студента.
- Отправка данных на `/api/check` с `FormData`.
- Валидация на фронте и бэке:
  - ответы студента обязательны;
  - при режиме изображения файл обязателен;
  - размер файла не более 5 МБ.

## Требования

- Node.js 18+ (рекомендуется LTS).
- Ключ OpenRouter API.

## Установка

```bash
npm install
```

## Настройка переменных окружения

Создайте/обновите файл `.env` в корне проекта:

```env
PORT=3000
OPENROUTER_API_KEY=ваш_ключ_openrouter
OPENROUTER_MODEL=google/gemini-flash-1.5
OPENROUTER_MODEL_FALLBACK=meta-llama/llama-3.2-90b-vision-instruct:free
OPENROUTER_REFERER=http://localhost:3000
OPENROUTER_APP_TITLE=EduCheck AI
```

## Запуск

```bash
npm start
```

После запуска приложение доступно по адресу:

- [http://localhost:3000](http://localhost:3000)

## API

### `POST /api/check`

`multipart/form-data`, поля:

- `answers` (string, обязательно) — ответы студента;
- `image` (file, опционально) — изображение с вопросами, до 5 МБ;
- `questionsText` (string, опционально) — вопросы текстом.

Нужно передать **либо** `image`, **либо** `questionsText`.

Успешный ответ:

```json
{
  "results": [
    {
      "question": "string",
      "correctAnswer": "string",
      "missed": "string",
      "grade": 4,
      "gradeComment": "string",
      "followUpQuestions": ["string", "string"]
    }
  ]
}
```

Ошибки возвращаются в формате:

```json
{
  "error": "Описание ошибки"
}
```

Типичные коды ответа:
- `400` — ошибка валидации входных данных (нет ответов, нет вопросов/изображения, некорректный файл).
- `429` — лимит OpenRouter.
- `502` — модель вернула невалидный или пустой JSON.
- `500` — внутренняя ошибка сервера или конфигурации.
