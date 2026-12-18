const AI_API_URL = (
  process.env.AI_API_URL ||
  'https://ziraaaxo--afhiat-farma-forecast-api-fastapi-app.modal.run'
).replace(/\/+$/, '');

const AI_TIMEOUT_MS = Math.max(3000, Number(process.env.AI_TIMEOUT_MS) || 25000);
const MAX_BATCH_SIZE = 1000;

function getWibDateString(date = new Date()) {
  // Format YYYY-MM-DD sesuai WIB (UTC+7)
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

async function requestAi(path, options = {}, timeoutMs = AI_TIMEOUT_MS) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(`${AI_API_URL}${path}`, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
      signal: controller.signal,
    });

    const rawText = await res.text();
    let payload = null;
    try {
      payload = rawText ? JSON.parse(rawText) : null;
    } catch {
      payload = { raw: rawText };
    }

    if (!res.ok) {
      const detail =
        typeof payload?.detail === 'string'
          ? payload.detail
          : JSON.stringify(payload?.detail || payload || res.statusText);
      const err = new Error(`AI API ${path} gagal (${res.status}): ${detail}`);
      err.status = res.status;
      throw err;
    }

    return payload;
  } catch (err) {
    if (err.name === 'AbortError') {
      throw new Error(`AI API ${path} timeout setelah ${timeoutMs}ms`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function checkAiHealth(timeoutMs = 10000) {
  return requestAi('/health', { method: 'GET' }, timeoutMs);
}

async function getSkuMetadata(idObat) {
  return requestAi(`/skus/${encodeURIComponent(idObat)}`, { method: 'GET' });
}

async function predictSingle(item) {
  return requestAi('/predict', {
    method: 'POST',
    body: JSON.stringify(item),
  });
}

async function predictBatch(items) {
  if (!Array.isArray(items) || items.length === 0) {
    return { count: 0, summary_status: {}, predictions: [] };
  }

  const predictions = [];
  const summaryStatus = {};

  for (let i = 0; i < items.length; i += MAX_BATCH_SIZE) {
    const chunk = items.slice(i, i + MAX_BATCH_SIZE);
    const res = await requestAi('/predict/batch', {
      method: 'POST',
      body: JSON.stringify({ items: chunk }),
    });

    if (Array.isArray(res?.predictions)) {
      predictions.push(...res.predictions);
    }
    if (res?.summary_status && typeof res.summary_status === 'object') {
      for (const [k, v] of Object.entries(res.summary_status)) {
        summaryStatus[k] = (summaryStatus[k] || 0) + Number(v || 0);
      }
    }
  }

  return {
    count: predictions.length,
    summary_status: summaryStatus,
    predictions,
  };
}

module.exports = {
  AI_API_URL,
  getWibDateString,
  checkAiHealth,
  getSkuMetadata,
  predictSingle,
  predictBatch,
};