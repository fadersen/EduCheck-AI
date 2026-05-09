"use strict";

const test = require("node:test");
const assert = require("node:assert");

const {
  safeParseModelJson,
  normalizeModelPayload,
  applyAnswerQualityFloor,
} = require("../services/openrouter.js");

test("safeParseModelJson: чистый JSON", () => {
  const out = safeParseModelJson('{"results":[{"grade":3}]}');
  assert.strictEqual(out.results[0].grade, 3);
});

test("safeParseModelJson: JSON внутри markdown", () => {
  const raw = "```json\n{\"results\":[]}\n```";
  assert.deepStrictEqual(safeParseModelJson(raw), { results: [] });
});

test("normalizeModelPayload: нормализация полей", () => {
  const out = normalizeModelPayload({
    results: [
      {
        question: "Q1",
        grade: 4.2,
        gradeComment: "ok",
        correctAnswer: "a",
        missed: "m",
        followUpQuestions: [],
      },
    ],
  });
  assert.strictEqual(out.results[0].grade, 4.2);
  assert.strictEqual(out.results[0].question, "Q1");
});

test("applyAnswerQualityFloor: да при вопросе «сколько» даёт 1", () => {
  const normalized = normalizeModelPayload({
    results: [
      {
        question: "Сколько ног у носорога?",
        correctAnswer: "Четыре",
        missed: "—",
        grade: 4,
        gradeComment: "Завышено",
        followUpQuestions: [],
      },
    ],
  });
  applyAnswerQualityFloor(normalized, {
    questionLines: ["Сколько ног у носорога?"],
    answers: "да",
  });
  assert.strictEqual(normalized.results[0].grade, 1);
});

test("applyAnswerQualityFloor: числовой ответ не режется", () => {
  const normalized = normalizeModelPayload({
    results: [
      {
        question: "Сколько ног у носорога?",
        correctAnswer: "4",
        missed: "—",
        grade: 5,
        gradeComment: "Верно",
        followUpQuestions: [],
      },
    ],
  });
  applyAnswerQualityFloor(normalized, {
    questionLines: ["Сколько ног у носорога?"],
    answers: "4",
  });
  assert.strictEqual(normalized.results[0].grade, 5);
});
