import { httpError } from './errors.js';

const calls = [];
const PROVIDERS = new Set(['mistral', 'gemini']);

export function assertAiRateLimit({ maxPerMinute = 20, windowMs = 60000 } = {}) {
  const now = Date.now();
  while (calls.length && now - calls[0] > windowMs) calls.shift();
  if (calls.length >= maxPerMinute) throw httpError(429, 'Trop de demandes IA. Patiente un instant avant de réessayer.');
  calls.push(now);
}

export function resetAiRateLimit() {
  calls.length = 0;
}

export function getAiProvider() {
  const selected = process.env.AI_PROVIDER;
  if (PROVIDERS.has(selected)) return selected;
  if (process.env.GEMINI_API_KEY && !process.env.MISTRAL_API_KEY) return 'gemini';
  return 'mistral';
}

export function hasAiKey(provider = getAiProvider()) {
  return Boolean(provider === 'gemini' ? process.env.GEMINI_API_KEY : process.env.MISTRAL_API_KEY);
}

export function getAiModel(provider = getAiProvider()) {
  return provider === 'gemini'
    ? process.env.GEMINI_MODEL || 'gemini-3-flash-preview'
    : process.env.MISTRAL_MODEL || 'mistral-small-latest';
}

async function readErrorDetails(response) {
  try {
    const data = await response.json();
    return data.error && typeof data.error === 'object' ? data.error : data;
  } catch {
    return {};
  }
}

async function aiHttpError(response, provider) {
  const details = await readErrorDetails(response);
  const status = [400, 401, 402, 403, 404, 429].includes(response.status) ? response.status : 502;
  const error = httpError(status, `Erreur IA ${response.status}.`);
  error.provider = provider;
  error.apiStatus = response.status;
  error.code = details.code;
  error.type = details.type;
  error.apiMessage = details.message;
  return error;
}

export async function mistralFetch(url, options = {}) {
  assertAiRateLimit();
  const response = await fetch(url, options);
  if (!response.ok) throw await aiHttpError(response, 'mistral');
  return response;
}

export async function geminiFetch(url, options = {}) {
  assertAiRateLimit();
  const response = await fetch(url, options);
  if (!response.ok) throw await aiHttpError(response, 'gemini');
  return response;
}

function timeoutSignal(provider = getAiProvider()) {
  const configured = provider === 'gemini'
    ? Number(process.env.GEMINI_TIMEOUT_MS)
    : Number(process.env.MISTRAL_TIMEOUT_MS);
  return AbortSignal.timeout(configured > 0 ? configured : 60000);
}

export async function generateAiText({ system, user, temperature = 0.2, provider: requestedProvider, model: requestedModel } = {}) {
  const provider = requestedProvider || getAiProvider();
  if (!PROVIDERS.has(provider)) throw httpError(400, 'Fournisseur IA invalide.');
  const apiKey = provider === 'gemini' ? process.env.GEMINI_API_KEY : process.env.MISTRAL_API_KEY;
  if (!apiKey) {
    const error = httpError(401, `Clé API ${provider === 'gemini' ? 'Gemini' : 'Mistral'} absente.`);
    error.provider = provider;
    throw error;
  }
  const model = requestedModel || getAiModel(provider);
  if (provider === 'gemini') {
    const response = await geminiFetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      signal: timeoutSignal(provider),
      headers: {
        'content-type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: `${system}\n\n${user}` }] }],
        generationConfig: { temperature, responseMimeType: 'application/json' },
      }),
    });
    const data = await response.json();
    const text = data.candidates?.[0]?.content?.parts?.map((part) => part.text || '').join('') || '';
    if (!text) throw httpError(502, 'Réponse Gemini invalide.');
    return { text, provider, model };
  }
  const response = await mistralFetch('https://api.mistral.ai/v1/chat/completions', {
    method: 'POST',
    signal: timeoutSignal(provider),
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      temperature,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    }),
  });
  const data = await response.json();
  const text = data.choices?.[0]?.message?.content || '';
  if (!text) throw httpError(502, 'Réponse Mistral invalide.');
  return { text, provider, model };
}

export async function testAiConnection({ provider = getAiProvider(), model } = {}) {
  const result = await generateAiText({
    provider,
    model,
    system: 'Tu vérifies une connexion IA. Réponds uniquement par OK.',
    user: 'OK',
    temperature: 0,
  });
  return { provider: result.provider, model: result.model };
}

export function aiNotice(error) {
  const provider = error?.provider;
  if (provider === 'gemini') {
    if ([400, 401, 403].includes(error?.apiStatus) || [400, 401, 403].includes(error?.statusCode)) {
      return 'Clé ou accès Gemini invalide ; génération locale utilisée.';
    }
    if (error?.apiStatus === 404 || error?.statusCode === 404) return 'Modèle Gemini introuvable ; génération locale utilisée.';
    if (error?.apiStatus === 429 || error?.statusCode === 429) return 'Limite de demandes Gemini atteinte ; génération locale utilisée.';
    if (error?.apiStatus === 503 || error?.statusCode === 503) return 'Gemini temporairement indisponible (surcharge du modèle) ; génération locale utilisée. Réessaie dans quelques instants.';
    const detail = error?.apiStatus ? `HTTP ${error.apiStatus}` : error?.message || 'erreur inconnue';
    return `Gemini indisponible (${detail}) ; génération locale utilisée.`;
  }
  if (error?.statusCode === 402 || error?.apiStatus === 402 || String(error?.code) === '2314' || error?.type === 'billing_no_api_budget_configured') {
    return 'Accès API Mistral impossible : abonnement ou budget API requis. Vérifie la facturation dans ta console Mistral ; génération locale utilisée.';
  }
  if (error?.statusCode === 401 || error?.apiStatus === 401) return 'Clé Mistral invalide ou expirée ; génération locale utilisée.';
  if (error?.statusCode === 429 || error?.apiStatus === 429) return 'Limite de demandes IA atteinte ; génération locale utilisée.';
  if (error?.apiStatus === 404 || error?.statusCode === 404) return 'Modèle Mistral introuvable ; génération locale utilisée.';
  const detail = error?.apiStatus ? `HTTP ${error.apiStatus}` : error?.message || 'erreur inconnue';
  return `IA indisponible (${detail}) ; génération locale utilisée.`;
}
