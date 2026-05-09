const modeButtons = document.querySelectorAll(".mode-btn");
const photoPanel = document.getElementById("photo-panel");
const textPanel = document.getElementById("text-panel");
const topicPanel = document.getElementById("topic-panel");
const topicNameInput = document.getElementById("topic-name-input");
const generateTopicBtn = document.getElementById("generate-topic-btn");
const generatedQuestionsBlock = document.getElementById("generated-questions-block");
const generatedQuestionsList = document.getElementById("generated-questions-list");
const imageInput = document.getElementById("question-image");
const imagePreview = document.getElementById("image-preview");
const imagePreviewWrapper = document.getElementById("image-preview-wrapper");
const questionsTextarea = document.getElementById("questions-text");
const answersTextarea = document.getElementById("answers-text");
const form = document.getElementById("test-form");
const resultBox = document.getElementById("result-box");
const resultTextNode = document.getElementById("result-text");
const themeBtn = document.getElementById("theme-btn");
const pageTabButtons = document.querySelectorAll(".page-tab-btn");
const checkTabPanel = document.getElementById("check-tab-panel");
const historyTabPanel = document.getElementById("history-tab-panel");
const historyList = document.getElementById("history-list");
const resultContent = document.createElement("div");

resultContent.id = "result-content";
resultTextNode.replaceWith(resultContent);

const resultDismissBtn = document.getElementById("result-dismiss-btn");
const resultExportActions = document.getElementById("result-export-actions");
const resultCopyReportBtn = document.getElementById("result-copy-report-btn");
const resultDownloadJsonBtn = document.getElementById("result-download-json-btn");
const answersHint = document.getElementById("answers-hint");

/** Последний успешный результат проверки — для копирования и скачивания JSON. */
let lastExportPayload = null;

function setResultDismissVisible(visible) {
  if (resultDismissBtn) resultDismissBtn.hidden = !visible;
}

function setResultExportVisible(visible) {
  if (resultExportActions) resultExportActions.hidden = !visible;
}

function dismissCurrentResult() {
  localStorage.removeItem(CURRENT_RESULT_KEY);
  resultContent.innerHTML = "";
  resultBox.hidden = true;
  lastExportPayload = null;
  setResultDismissVisible(false);
  setResultExportVisible(false);
}

function buildExportReportText(payload) {
  const results = normalizeQuestions(payload);
  if (!results.length) return "";
  const lines = ["EduCheck AI — отчёт по проверке", `Дата: ${new Date().toLocaleString("ru-RU")}`, ""];
  results.forEach((item, index) => {
    lines.push(`Вопрос ${index + 1}: ${item.question || ""}`);
    lines.push(`Оценка: ${item.grade ?? ""} / 5`);
    lines.push(`Комментарий: ${item.gradeComment || ""}`);
    lines.push(`Эталонный ответ: ${item.correctAnswer || ""}`);
    lines.push(`Замечания: ${item.missed || ""}`);
    const fus = Array.isArray(item.followUpQuestions) ? item.followUpQuestions : [];
    if (fus.length) lines.push(`Уточняющие вопросы: ${fus.join("; ")}`);
    lines.push("");
  });
  return lines.join("\n");
}

async function copyReportToClipboard() {
  if (!lastExportPayload) return;
  const text = buildExportReportText(lastExportPayload);
  if (!text.trim()) {
    try {
      await navigator.clipboard.writeText(JSON.stringify(lastExportPayload, null, 2));
    } catch (_err) {
      window.prompt("Скопируйте вручную:", JSON.stringify(lastExportPayload, null, 2));
    }
    return;
  }
  try {
    await navigator.clipboard.writeText(text);
  } catch (_err) {
    window.prompt("Скопируйте отчёт вручную:", text);
    return;
  }
  const btn = resultCopyReportBtn;
  const prev = btn && btn.textContent;
  if (btn) {
    btn.textContent = "Скопировано";
    window.setTimeout(() => {
      btn.textContent = prev || "Копировать отчёт";
    }, 2000);
  }
}

function downloadResultJson() {
  if (!lastExportPayload) return;
  const blob = new Blob([JSON.stringify(lastExportPayload, null, 2)], { type: "application/json;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `educheck-result-${Date.now()}.json`;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

if (resultDismissBtn) {
  resultDismissBtn.addEventListener("click", () => {
    dismissCurrentResult();
  });
}

if (resultCopyReportBtn) {
  resultCopyReportBtn.addEventListener("click", () => {
    copyReportToClipboard();
  });
}

if (resultDownloadJsonBtn) {
  resultDownloadJsonBtn.addEventListener("click", () => {
    downloadResultJson();
  });
}

let currentMode = "photo";
let loaderIntervalId = null;
const MAX_FILE_SIZE_BYTES = 5 * 1024 * 1024;
const THEME_KEY = "educheck-theme";
const CURRENT_RESULT_KEY = "educheck-current-result";
const HISTORY_KEY = "educheck-history";
const HISTORY_LIMIT = 30;
let historyEntries = [];
let topicSession = { topic: "", questions: [] };

function resetTopicSession() {
  topicSession = { topic: "", questions: [] };
  if (topicNameInput) topicNameInput.value = "";
  if (generatedQuestionsBlock) generatedQuestionsBlock.classList.add("hidden");
  if (generatedQuestionsList) generatedQuestionsList.innerHTML = "";
}

function updateAnswersPlaceholder() {
  if (!answersTextarea) return;
  if (currentMode === "topic") {
    answersTextarea.placeholder =
      "Ответьте на каждый вопрос по порядку (можно с номерами 1., 2., …)";
  } else {
    answersTextarea.placeholder = "Введите ответы студента...";
  }
}

function updateSubmitLabel() {
  const label = document.querySelector(".submit-btn-label");
  if (!label) return;
  label.textContent = currentMode === "topic" ? "Проверить ответы" : "Проверить знания";
}

function updatePhotoPreviewUI() {
  const hasPreview =
    !imagePreviewWrapper.hidden && Boolean(imagePreview.getAttribute("src"));
  photoPanel.classList.toggle("photo-panel--has-preview", hasPreview);
}

function clearImagePreview() {
  imageInput.value = "";
  imagePreview.removeAttribute("src");
  imagePreviewWrapper.hidden = true;
  updatePhotoPreviewUI();
}

function setMode(mode) {
  currentMode = mode;

  modeButtons.forEach((button) => {
    const isActive = button.dataset.mode === mode;
    button.classList.toggle("active", isActive);
    button.setAttribute("aria-pressed", isActive ? "true" : "false");
  });

  photoPanel.classList.toggle("hidden", mode !== "photo");
  textPanel.classList.toggle("hidden", mode !== "text");
  if (topicPanel) topicPanel.classList.toggle("hidden", mode !== "topic");

  if (mode !== "topic") {
    resetTopicSession();
  }

  if (mode === "photo") {
    questionsTextarea.value = "";
  } else if (mode === "text") {
    clearImagePreview();
  } else if (mode === "topic") {
    questionsTextarea.value = "";
    clearImagePreview();
  }

  updateAnswersPlaceholder();
  updateSubmitLabel();
  if (answersHint) answersHint.hidden = mode === "photo";
}

function applyTheme(theme) {
  document.body.setAttribute("data-theme", theme);
  themeBtn.setAttribute(
    "aria-label",
    theme === "dark" ? "Переключить на светлую тему" : "Переключить на тёмную тему",
  );
}

function initTheme() {
  const savedTheme = localStorage.getItem(THEME_KEY);
  applyTheme(savedTheme === "dark" ? "dark" : "light");
}

modeButtons.forEach((button) => {
  button.addEventListener("click", () => {
    setMode(button.dataset.mode);
  });
});

if (generateTopicBtn && topicNameInput && generatedQuestionsList && generatedQuestionsBlock) {
  generateTopicBtn.addEventListener("click", async () => {
    const topic = topicNameInput.value.trim();
    if (!topic) {
      showError("Введите название темы.");
      return;
    }
    generateTopicBtn.disabled = true;
    const prevText = generateTopicBtn.textContent;
    generateTopicBtn.textContent = "Генерация…";

    showLoader(
      "Запрос к нейросети (OpenRouter, те же модели, что и для проверки)",
      "Генерируем вопросы по теме…",
    );

    try {
      const response = await fetch("/api/generate-topic-questions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ topic }),
      });
      const payload = await response.json().catch(() => null);

      if (!response.ok) {
        if (response.status === 429) {
          showRateLimitStatus(payload?.error || "Лимит запросов.");
          return;
        }
        throw new Error(formatApiErrorResponse(payload, response));
      }

      const questions = Array.isArray(payload?.questions) ? payload.questions : [];
      if (questions.length === 0) {
        throw new Error("Список вопросов пуст.");
      }

      topicSession = { topic: payload.topic || topic, questions };
      generatedQuestionsList.innerHTML = questions
        .map((q) => `<li>${escapeHtml(String(q))}</li>`)
        .join("");
      generatedQuestionsBlock.classList.remove("hidden");
      hideLoader();
      resultContent.innerHTML = "";
      resultBox.hidden = true;
      setResultDismissVisible(false);
    } catch (error) {
      showError(formatFetchFailureMessage(error));
    } finally {
      hideLoader();
      generateTopicBtn.disabled = false;
      generateTopicBtn.textContent = prevText;
    }
  });
}

function handleImageFile(file, clearInputOnError) {
  if (!file) {
    clearImagePreview();
    return;
  }

  if (!file.type || !file.type.startsWith("image/")) {
    if (clearInputOnError) imageInput.value = "";
    showError("Можно загружать только изображения.");
    return;
  }

  if (file.size > MAX_FILE_SIZE_BYTES) {
    if (clearInputOnError) imageInput.value = "";
    clearImagePreview();
    showError("Размер изображения не должен превышать 5 МБ.");
    return;
  }

  const reader = new FileReader();
  reader.onload = (loadEvent) => {
    imagePreview.src = loadEvent.target.result;
    imagePreviewWrapper.hidden = false;
    updatePhotoPreviewUI();
  };
  reader.readAsDataURL(file);
}

imageInput.addEventListener("change", (event) => {
  const file = event.target.files && event.target.files[0];
  if (!file) {
    clearImagePreview();
    return;
  }
  handleImageFile(file, true);
});

const imageReplaceBtn = document.getElementById("image-replace-btn");
if (imageReplaceBtn) {
  imageReplaceBtn.addEventListener("click", () => {
    clearImagePreview();
    imageInput.click();
  });
}

const imageDropZone = document.getElementById("image-drop-zone");
if (imageDropZone) {
  ["dragenter", "dragover"].forEach((type) => {
    imageDropZone.addEventListener(type, (e) => {
      e.preventDefault();
      e.stopPropagation();
      imageDropZone.classList.add("image-drop-zone--drag");
    });
  });
  ["dragleave", "drop"].forEach((type) => {
    imageDropZone.addEventListener(type, (e) => {
      e.preventDefault();
      e.stopPropagation();
      imageDropZone.classList.remove("image-drop-zone--drag");
    });
  });
  imageDropZone.addEventListener("drop", (e) => {
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (!file) return;
    try {
      const dt = new DataTransfer();
      dt.items.add(file);
      imageInput.files = dt.files;
    } catch (_err) {
      handleImageFile(file, false);
      return;
    }
    handleImageFile(file, true);
  });
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

/** Собирает текст ошибки из JSON API (поля error + details) и статуса HTTP. */
function formatApiErrorResponse(payload, response) {
  const statusLine = response
    ? `Ошибка сервера: ${response.status}${response.statusText ? ` (${response.statusText})` : ""}`
    : "Сервер не ответил.";
  if (!payload || typeof payload !== "object") return statusLine;
  const err = payload.error != null ? String(payload.error).trim() : "";
  const det = payload.details != null ? String(payload.details).trim() : "";
  if (det && err && det !== err && !err.includes(det)) {
    return `${err} — ${det}`;
  }
  if (det && !err) return det;
  if (err) return err;
  return statusLine;
}

function formatFetchFailureMessage(error) {
  if (error instanceof TypeError && String(error.message).includes("fetch")) {
    return "Не удалось связаться с сервером. На бесплатном Render первый запрос после простоя может занять до минуты — повторите ещё раз. Если ошибка повторяется, проверьте логи сервиса и переменную OPENROUTER_API_KEY в Render → Environment.";
  }
  return error.message || "Неизвестная ошибка";
}

function scoreColor(score) {
  if (score >= 4.5) return "#1f9d57";
  if (score >= 3) return "#d08700";
  return "#d64545";
}

function toNumberScore(value) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return 1;
  return Math.min(5, Math.max(1, numeric));
}

function normalizeQuestions(payload) {
  if (Array.isArray(payload?.results)) return payload.results;
  return [];
}

function cloneData(value) {
  return JSON.parse(JSON.stringify(value));
}

function toIsoNow() {
  return new Date().toISOString();
}

function formatHistoryDate(isoDate) {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return "Неизвестная дата";
  return date.toLocaleString("ru-RU");
}

function formatHistoryDateShort(isoDate) {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleDateString("ru-RU", { day: "2-digit", month: "short" });
}

function renderHistoryChart() {
  const wrap = document.getElementById("history-chart-wrap");
  const host = document.getElementById("history-chart-host");
  const trendEl = document.getElementById("history-chart-trend");
  if (!wrap || !host || !trendEl) return;

  if (!Array.isArray(historyEntries) || historyEntries.length === 0) {
    wrap.hidden = true;
    host.innerHTML = "";
    trendEl.textContent = "";
    return;
  }

  wrap.hidden = false;

  const sorted = [...historyEntries].sort(
    (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
  );

  const points = sorted.map((entry) => ({
    grade: Math.min(5, Math.max(1, Number(entry.averageGrade) || 0)),
    label: formatHistoryDateShort(entry.createdAt),
    fullDate: formatHistoryDate(entry.createdAt),
  }));

  const W = 520;
  const H = 200;
  const padL = 40;
  const padR = 12;
  const padT = 14;
  const padB = 34;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;
  const n = points.length;

  function xAt(i) {
    if (n <= 1) return padL + innerW / 2;
    return padL + (innerW * i) / (n - 1);
  }

  function yAt(g) {
    const t = (g - 1) / 4;
    return padT + innerH * (1 - t);
  }

  const linePoints = points.map((p, i) => `${xAt(i)},${yAt(p.grade)}`).join(" ");
  const areaPoints =
    n >= 2 ? `${padL},${padT + innerH} ${linePoints} ${padL + innerW},${padT + innerH}` : "";

  const grades = points.map((p) => p.grade);
  const firstG = grades[0];
  const lastG = grades[grades.length - 1];
  const delta = lastG - firstG;

  if (n >= 2) {
    if (delta > 0.2) {
      trendEl.textContent = `Тенденция: средний балл вырос примерно на ${delta.toFixed(2)} по сравнению с началом истории.`;
    } else if (delta < -0.2) {
      trendEl.textContent = `Тенденция: средний балл снизился примерно на ${Math.abs(delta).toFixed(2)} по сравнению с началом истории.`;
    } else {
      trendEl.textContent =
        "Тенденция: средний балл держится примерно на одном уровне между ранними и поздними проверками.";
    }
  } else {
    trendEl.textContent =
      "После следующих проверок здесь появится линия тренда между несколькими сессиями.";
  }

  const axisColor = "var(--history-chart-axis, #94a3b8)";
  const gridColor = "var(--history-chart-grid, rgba(148, 163, 184, 0.35))";
  const lineStroke = "url(#historyGradeGradient)";

  const yTicks = [1, 2, 3, 4, 5];
  const gridLines = yTicks
    .map((g) => {
      const y = yAt(g);
      return `<line x1="${padL}" y1="${y}" x2="${padL + innerW}" y2="${y}" stroke="${gridColor}" stroke-width="1" stroke-dasharray="4 4"/>`;
    })
    .join("");

  const yLabels = yTicks
    .map((g) => {
      const y = yAt(g);
      return `<text x="${padL - 8}" y="${y + 4}" text-anchor="end" font-size="11" fill="${axisColor}" font-family="Inter, sans-serif">${g}</text>`;
    })
    .join("");

  const dots = points
    .map((p, i) => {
      const cx = xAt(i);
      const cy = yAt(p.grade);
      const fill = scoreColor(p.grade);
      return `<circle cx="${cx}" cy="${cy}" r="5" fill="${fill}" stroke="var(--history-chart-dot-ring)" stroke-width="2"><title>${escapeHtml(p.fullDate)} — балл ${p.grade}</title></circle>`;
    })
    .join("");

  const xLabels = points
    .map((p, i) => {
      const x = xAt(i);
      return `<text x="${x}" y="${H - 8}" text-anchor="middle" font-size="10" fill="${axisColor}" font-family="Inter, sans-serif">${escapeHtml(p.label)}</text>`;
    })
    .join("");

  const lineAndArea =
    n >= 2
      ? `<polyline fill="none" stroke="${lineStroke}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" points="${linePoints}"/>
      <polygon fill="url(#historyAreaFade)" points="${areaPoints}" opacity="0.9"/>`
      : "";

  host.innerHTML = `
    <svg viewBox="0 0 ${W} ${H}" class="history-chart-svg" preserveAspectRatio="xMidYMid meet" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="historyGradeGradient" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stop-color="#667eea"/>
          <stop offset="100%" stop-color="#764ba2"/>
        </linearGradient>
        <linearGradient id="historyAreaFade" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#667eea" stop-opacity="0.18"/>
          <stop offset="100%" stop-color="#667eea" stop-opacity="0"/>
        </linearGradient>
      </defs>
      ${gridLines}
      ${yLabels}
      ${lineAndArea}
      ${dots}
      ${xLabels}
    </svg>
  `;

  const ariaSummary = `График среднего балла по ${n} проверкам. От ${firstG.toFixed(1)} до ${lastG.toFixed(1)} баллов.`;
  wrap.setAttribute("aria-label", ariaSummary);
}

function computeAverageGrade(results) {
  if (!Array.isArray(results) || results.length === 0) return 0;
  const total = results.reduce((acc, item) => acc + toNumberScore(item.grade), 0);
  return Math.round((total / results.length) * 100) / 100;
}

function loadHistory() {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (_error) {
    return [];
  }
}

function persistHistory() {
  localStorage.setItem(HISTORY_KEY, JSON.stringify(historyEntries));
}

function saveCurrentResult(payload) {
  localStorage.setItem(CURRENT_RESULT_KEY, JSON.stringify(payload));
}

function loadCurrentResult() {
  try {
    const raw = localStorage.getItem(CURRENT_RESULT_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (_error) {
    return null;
  }
}

function renderHistoryList() {
  if (!historyList) return;
  if (!Array.isArray(historyEntries) || historyEntries.length === 0) {
    historyList.innerHTML = `<p class="history-empty">История пока пуста.</p>`;
    renderHistoryChart();
    return;
  }

  historyList.innerHTML = historyEntries
    .map((entry) => {
      return `
        <article class="history-item">
          <div class="history-meta">
            <p><strong>Дата:</strong> ${escapeHtml(formatHistoryDate(entry.createdAt))}</p>
            <p><strong>Количество вопросов:</strong> ${escapeHtml(entry.questionCount)}</p>
            <p><strong>Средний балл:</strong> ${escapeHtml(entry.averageGrade)}</p>
          </div>
          <div class="history-item-actions">
            <button type="button" class="history-view-btn" data-history-id="${escapeHtml(entry.id)}">Посмотреть</button>
            <button type="button" class="history-delete-btn" data-history-id="${escapeHtml(entry.id)}">Удалить</button>
          </div>
        </article>
      `;
    })
    .join("");
  renderHistoryChart();
}

function addHistoryEntry(payload) {
  const questions = normalizeQuestions(payload);
  const entry = {
    id: `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`,
    createdAt: toIsoNow(),
    questionCount: questions.length,
    averageGrade: computeAverageGrade(questions),
    payload: cloneData(payload),
  };
  historyEntries.unshift(entry);
  historyEntries = historyEntries.slice(0, HISTORY_LIMIT);
  persistHistory();
  renderHistoryList();
}

function updateLatestHistoryFromCurrentResult(payload) {
  if (!Array.isArray(historyEntries) || historyEntries.length === 0) return;
  const latest = historyEntries[0];
  const questions = normalizeQuestions(payload);
  latest.payload = cloneData(payload);
  latest.questionCount = questions.length;
  latest.averageGrade = computeAverageGrade(questions);
  persistHistory();
  renderHistoryList();
}

function removeHistoryEntryById(id) {
  historyEntries = historyEntries.filter((entry) => entry.id !== id);
  persistHistory();
  renderHistoryList();
}

function clearAllHistory() {
  historyEntries = [];
  persistHistory();
  renderHistoryList();
}

function removeQuestionFromResult(questionIndex) {
  if (!Number.isFinite(questionIndex)) return;
  const currentPayload = loadCurrentResult();
  if (!currentPayload || !Array.isArray(currentPayload.results)) return;
  if (questionIndex < 0 || questionIndex >= currentPayload.results.length) return;
  if (!window.confirm("Удалить этот вопрос из текущего результата?")) return;

  currentPayload.results.splice(questionIndex, 1);
  if (currentPayload.results.length === 0) {
    localStorage.removeItem(CURRENT_RESULT_KEY);
    resultContent.innerHTML = "";
    resultBox.hidden = true;
    lastExportPayload = null;
    setResultDismissVisible(false);
    setResultExportVisible(false);
    updateLatestHistoryFromCurrentResult({ results: [] });
    return;
  }
  saveCurrentResult(currentPayload);
  updateLatestHistoryFromCurrentResult(currentPayload);
  renderResult(currentPayload, { saveToStorage: false, addToHistory: false });
}

function setActiveTab(tab) {
  const showHistory = tab === "history";
  checkTabPanel.classList.toggle("hidden", showHistory);
  historyTabPanel.classList.toggle("hidden", !showHistory);
  pageTabButtons.forEach((button) => {
    const isActive = button.dataset.tab === tab;
    button.classList.toggle("active", isActive);
    button.setAttribute("aria-pressed", isActive ? "true" : "false");
  });
}

function renderList(title, items) {
  if (!Array.isArray(items) || items.length === 0) {
    return `
      <div class="result-list-block">
        <strong>${title}:</strong>
        <span>нет</span>
      </div>
    `;
  }

  const content = items
    .map((item) => `<li>${escapeHtml(item)}</li>`)
    .join("");

  return `
    <div class="result-list-block">
      <strong>${title}:</strong>
      <ul>${content}</ul>
    </div>
  `;
}

function renderResult(payload, options = {}) {
  const saveToStorage = options.saveToStorage !== false;
  const addToHistory = options.addToHistory !== false;
  const questions = normalizeQuestions(payload);

  if (questions.length === 0) {
    lastExportPayload = cloneData(payload);
    resultContent.innerHTML = `
      <p>Сервер вернул ответ, но результаты по вопросам не найдены.</p>
      <pre>${escapeHtml(JSON.stringify(payload, null, 2))}</pre>
    `;
    resultBox.hidden = false;
    setResultDismissVisible(true);
    setResultExportVisible(true);
    return;
  }

  lastExportPayload = cloneData({ results: questions });

  const html = questions
    .map((item, index) => {
      const score = toNumberScore(item.grade ?? 1);
      const color = scoreColor(score);
      const questionText = item.question || `Вопрос ${index + 1}`;
      const comment = item.gradeComment || "Комментарий отсутствует";
      const correctAnswer = item.correctAnswer || "Корректный ответ не предоставлен.";
      const missed = item.missed || "Нет замечаний.";
      const followUps = Array.isArray(item.followUpQuestions) ? item.followUpQuestions : [];

      const followUpsHtml = followUps
        .map((followUpQuestion, followUpIndex) => {
          const controlId = `follow-up-answer-${index}-${followUpIndex}`;
          return `
            <div class="follow-up-item" data-question-index="${index}" data-follow-up-index="${followUpIndex}">
              <p class="follow-up-question"><strong>Уточняющий вопрос ${followUpIndex + 1}:</strong> ${escapeHtml(followUpQuestion)}</p>
              <textarea class="follow-up-answer" id="${controlId}" rows="3" placeholder="Введите ответ на уточняющий вопрос..."></textarea>
              <button type="button" class="follow-up-submit-btn">Проверить уточняющий ответ</button>
              <p class="follow-up-feedback" hidden></p>
            </div>
          `;
        })
        .join("");

      return `
        <article class="result-item" data-question-index="${index}" data-grade="${score}" style="--i: ${index}; --stripe: ${color};">
          <div class="result-item-header">
            <h3 class="result-question">${escapeHtml(questionText)}</h3>
            <div class="result-item-header-right">
              <span class="result-score" style="color:${color};">Оценка: <span class="score-value">${escapeHtml(score)}</span> / 5</span>
              <div class="result-item-actions">
                <button type="button" class="result-collapse-btn" aria-expanded="true">Свернуть</button>
                <button type="button" class="result-remove-btn">Удалить вопрос</button>
              </div>
            </div>
          </div>
          <div class="result-item-body">
            <p class="result-comment"><strong>Правильный ответ:</strong> ${escapeHtml(correctAnswer)}</p>
            <p class="result-comment">${escapeHtml(comment)}</p>
            <p class="result-comment"><strong>Что не раскрыто:</strong> ${escapeHtml(missed)}</p>
            ${followUps.length === 0 ? renderList("Уточняющие вопросы", []) : `<div class="follow-up-list">${followUpsHtml}</div>`}
          </div>
        </article>
      `;
    })
    .join("");

  resultContent.innerHTML = html;
  resultBox.hidden = false;
  setResultDismissVisible(true);
  setResultExportVisible(true);

  if (saveToStorage) {
    const snapshot = cloneData({ results: questions });
    saveCurrentResult(snapshot);
    if (addToHistory) {
      addHistoryEntry(snapshot);
    }
  }
}

async function handleFollowUpSubmit(button) {
  const wrapper = button.closest(".follow-up-item");
  const resultItem = button.closest(".result-item");
  if (!wrapper || !resultItem) return;

  if (wrapper.dataset.awarded === "true") {
    const awardedFeedbackNode = wrapper.querySelector(".follow-up-feedback");
    if (awardedFeedbackNode) {
      awardedFeedbackNode.hidden = false;
      awardedFeedbackNode.textContent = "Бонус за этот уточняющий вопрос уже начислен.";
      awardedFeedbackNode.classList.remove("follow-up-feedback-success");
      awardedFeedbackNode.classList.add("follow-up-feedback-error");
    }
    return;
  }

  const questionIndex = Number(resultItem.dataset.questionIndex);
  const followUpIndex = Number(wrapper.dataset.followUpIndex);
  const answerField = wrapper.querySelector(".follow-up-answer");
  const feedbackNode = wrapper.querySelector(".follow-up-feedback");
  const questionNode = resultItem.querySelector(".result-question");
  const correctAnswerNode = resultItem.querySelector(".result-comment strong");
  const scoreValueNode = resultItem.querySelector(".score-value");
  const scoreBadge = resultItem.querySelector(".result-score");

  if (
    !Number.isFinite(questionIndex) ||
    !Number.isFinite(followUpIndex) ||
    !answerField ||
    !feedbackNode ||
    !questionNode ||
    !scoreValueNode ||
    !scoreBadge
  ) {
    return;
  }

  const followUpList = resultItem.querySelectorAll(".follow-up-question");
  const followUpQuestionText = followUpList[followUpIndex]?.textContent?.replace(/^Уточняющий вопрос \d+:\s*/i, "").trim() || "";
  const followUpAnswer = answerField.value.trim();
  const currentGrade = toNumberScore(resultItem.dataset.grade || scoreValueNode.textContent);

  if (!followUpAnswer) {
    feedbackNode.hidden = false;
    feedbackNode.textContent = "Введите ответ перед проверкой.";
    feedbackNode.classList.add("follow-up-feedback-error");
    return;
  }

  button.disabled = true;
  button.textContent = "Проверяем...";
  feedbackNode.hidden = true;
  feedbackNode.classList.remove("follow-up-feedback-success", "follow-up-feedback-error");

  const questionText = questionNode.textContent?.trim() || `Вопрос ${questionIndex + 1}`;
  const correctAnswerText = correctAnswerNode?.parentElement?.textContent
    ?.replace(/^Правильный ответ:\s*/i, "")
    .trim() || "";

  try {
    const response = await fetch("/api/follow-up-check", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        question: questionText,
        correctAnswer: correctAnswerText,
        followUpQuestion: followUpQuestionText,
        followUpAnswer,
        currentGrade,
      }),
    });

    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      throw new Error(formatApiErrorResponse(payload, response));
    }

    const newGrade = toNumberScore(payload?.newGrade ?? currentGrade);
    const feedback = payload?.feedback || "Комментарий не предоставлен.";
    const isCorrect = Boolean(payload?.isCorrect);

    resultItem.dataset.grade = String(newGrade);
    scoreValueNode.textContent = String(newGrade);
    scoreBadge.style.color = scoreColor(newGrade);

    feedbackNode.hidden = false;
    feedbackNode.textContent = isCorrect
      ? `Ответ зачтён. +${payload?.gradeDelta || 0} к оценке. ${feedback}`
      : `Ответ не зачтён. ${feedback}`;
    feedbackNode.classList.add(isCorrect ? "follow-up-feedback-success" : "follow-up-feedback-error");

    if (isCorrect) {
      wrapper.dataset.awarded = "true";
      answerField.disabled = true;
      button.disabled = true;
      button.textContent = "Бонус начислен";
      const currentPayload = loadCurrentResult();
      if (currentPayload && Array.isArray(currentPayload.results) && currentPayload.results[questionIndex]) {
        currentPayload.results[questionIndex].grade = newGrade;
        if (newGrade >= 5) {
          currentPayload.results[questionIndex].followUpQuestions = [];
          resultItem.querySelector(".follow-up-list")?.remove();
        }
        saveCurrentResult(currentPayload);
        updateLatestHistoryFromCurrentResult(currentPayload);
      }
    }
  } catch (error) {
    feedbackNode.hidden = false;
    feedbackNode.textContent = formatFetchFailureMessage(error);
    feedbackNode.classList.add("follow-up-feedback-error");
  } finally {
    if (wrapper.dataset.awarded !== "true") {
      button.disabled = false;
      button.textContent = "Проверить уточняющий ответ";
    }
  }
}

function showLoader(titleText = "Проверка ответов выполняется", hintText = "") {
  let dots = "";
  setResultDismissVisible(false);
  setResultExportVisible(false);
  resultContent.innerHTML = `
    <p class="loader-text">${escapeHtml(titleText)}<span id="loader-dots"></span></p>
    ${hintText ? `<p class="loader-hint">${escapeHtml(hintText)}</p>` : ""}
    <div class="loader-card">
      <div class="shimmer-line w-90"></div>
      <div class="shimmer-line"></div>
      <div class="shimmer-line w-70"></div>
    </div>
  `;
  resultBox.hidden = false;
  const dotsNode = document.getElementById("loader-dots");

  loaderIntervalId = window.setInterval(() => {
    dots = dots.length >= 3 ? "" : `${dots}.`;
    if (dotsNode) dotsNode.textContent = dots;
  }, 350);
}

function hideLoader() {
  if (loaderIntervalId !== null) {
    window.clearInterval(loaderIntervalId);
    loaderIntervalId = null;
  }
}

function showError(message) {
  lastExportPayload = null;
  resultContent.innerHTML = `
    <p class="error-title">Не удалось выполнить проверку.</p>
    <p class="error-message">${escapeHtml(message)}</p>
  `;
  resultBox.hidden = false;
  setResultDismissVisible(true);
  setResultExportVisible(false);
}

function showRateLimitStatus(message) {
  lastExportPayload = null;
  resultContent.innerHTML = `
    <div class="status-429">
      <p class="status-429-title">Лимит запросов к AI временно исчерпан</p>
      <p class="status-429-text">${escapeHtml(message)}</p>
      <p class="status-429-text">Попробуйте через 1-2 минуты или обновите API-ключ.</p>
    </div>
  `;
  resultBox.hidden = false;
  setResultDismissVisible(true);
  setResultExportVisible(false);
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const answers = answersTextarea.value.trim();
  const questionsText = questionsTextarea.value.trim();
  const file = imageInput.files && imageInput.files[0];

  if (!answers) {
    showError(currentMode === "topic" ? "Введите ответы на вопросы." : "Введите ответы студента.");
    return;
  }

  if (currentMode === "topic") {
    if (!topicSession.questions.length) {
      showError("Сначала сгенерируйте вопросы по теме кнопкой выше.");
      return;
    }
    const topicForCheck = (topicNameInput && topicNameInput.value.trim()) || topicSession.topic;
    if (!topicForCheck) {
      showError("Укажите название темы.");
      return;
    }

    showLoader();
    try {
      const response = await fetch("/api/check-topic", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          topic: topicForCheck,
          questions: topicSession.questions,
          answers,
        }),
      });

      const payload = await response.json().catch(() => null);

      if (!response.ok) {
        if (response.status === 429) {
          const rateMessage =
            payload && payload.error
              ? payload.error
              : "Сервис проверки временно ограничил количество запросов.";
          showRateLimitStatus(rateMessage);
          return;
        }
        throw new Error(formatApiErrorResponse(payload, response));
      }

      renderResult(payload, { saveToStorage: true, addToHistory: true });
    } catch (error) {
      showError(formatFetchFailureMessage(error));
    } finally {
      hideLoader();
    }
    return;
  }

  if (currentMode === "photo") {
    if (!file) {
      showError("Загрузите изображение с вопросами.");
      return;
    }

    if (file.size > MAX_FILE_SIZE_BYTES) {
      showError("Размер изображения не должен превышать 5 МБ.");
      return;
    }
  } else if (!questionsText) {
    showError("Введите текст вопросов.");
    return;
  }

  const formData = new FormData();
  formData.append("mode", currentMode);
  formData.append("answers", answers);

  if (currentMode === "photo") {
    formData.append("image", file);
  } else {
    formData.append("questionsText", questionsText);
  }

  showLoader();

  try {
    const response = await fetch("/api/check", {
      method: "POST",
      body: formData,
    });

    const payload = await response.json().catch(() => null);

    if (!response.ok) {
      if (response.status === 429) {
        const rateMessage =
          payload && payload.error
            ? payload.error
            : "Сервис проверки временно ограничил количество запросов.";
        showRateLimitStatus(rateMessage);
        return;
      }
      throw new Error(formatApiErrorResponse(payload, response));
    }

    const data = payload;
    renderResult(data, { saveToStorage: true, addToHistory: true });
  } catch (error) {
    showError(formatFetchFailureMessage(error));
  } finally {
    hideLoader();
  }
});

themeBtn.addEventListener("click", () => {
  const currentTheme = document.body.getAttribute("data-theme") === "dark" ? "dark" : "light";
  const nextTheme = currentTheme === "dark" ? "light" : "dark";
  localStorage.setItem(THEME_KEY, nextTheme);
  applyTheme(nextTheme);
});

pageTabButtons.forEach((button) => {
  button.addEventListener("click", () => {
    setActiveTab(button.dataset.tab);
  });
});

if (historyList) {
  historyList.addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;

    const viewBtn = target.closest(".history-view-btn");
    if (viewBtn) {
      const entryId = viewBtn.dataset.historyId;
      const entry = historyEntries.find((item) => item.id === entryId);
      if (!entry || !entry.payload) return;
      renderResult(entry.payload, { saveToStorage: true, addToHistory: false });
      setActiveTab("check");
      return;
    }

    const deleteBtn = target.closest(".history-delete-btn");
    if (deleteBtn) {
      const entryId = deleteBtn.dataset.historyId;
      if (!window.confirm("Удалить эту запись из истории?")) return;
      removeHistoryEntryById(entryId);
    }
  });
}

const historyClearBtn = document.getElementById("history-clear-btn");
if (historyClearBtn) {
  historyClearBtn.addEventListener("click", () => {
    if (historyEntries.length === 0) return;
    if (!window.confirm("Удалить всю историю проверок? Это действие нельзя отменить.")) return;
    clearAllHistory();
  });
}

resultContent.addEventListener("click", (event) => {
  const target = event.target;
  if (!(target instanceof HTMLElement)) return;

  const collapseBtn = target.closest(".result-collapse-btn");
  if (collapseBtn) {
    const article = collapseBtn.closest(".result-item");
    if (!article) return;
    const collapsed = article.classList.toggle("result-item--collapsed");
    collapseBtn.textContent = collapsed ? "Развернуть" : "Свернуть";
    collapseBtn.setAttribute("aria-expanded", collapsed ? "false" : "true");
    return;
  }

  const removeBtn = target.closest(".result-remove-btn");
  if (removeBtn) {
    const article = removeBtn.closest(".result-item");
    if (!article) return;
    const idx = Number(article.dataset.questionIndex);
    removeQuestionFromResult(idx);
    return;
  }

  if (target.classList.contains("follow-up-submit-btn")) {
    handleFollowUpSubmit(target);
  }
});

initTheme();
historyEntries = loadHistory();
renderHistoryList();
const storedResult = loadCurrentResult();
if (storedResult && Array.isArray(storedResult.results) && storedResult.results.length > 0) {
  renderResult(storedResult, { saveToStorage: false, addToHistory: false });
}
setActiveTab("check");
setMode("photo");
