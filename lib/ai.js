import { httpError } from './errors.js';

const calls = [];

export function assertAiRateLimit({ maxPerMinute = 20, windowMs = 60000 } = {}) {
  const now = Date.now();
  while (calls.length && now - calls[0] > windowMs) calls.shift();
  if (calls.length >= maxPerMinute) throw httpError(429, 'Trop de demandes IA. Patiente un instant avant de réessayer.');
  calls.push(now);
}

export function resetAiRateLimit() {
  calls.length = 0;
}

async function readErrorDetails(response) {
  try {
    const data = await response.json();
    return data.error && typeof data.error === 'object' ? data.error : data;
  } catch {
    return {};
  }
}

export async function mistralFetch(url, options = {}) {
  assertAiRateLimit();
  const response = await fetch(url, options);
  if (!response.ok) {
    const details = await readErrorDetails(response);
    const status = [401, 402, 429].includes(response.status) ? response.status : 502;
    const message = status === 401
      ? 'Clé API Mistral invalide ou expirée.'
      : status === 402
        ? 'Abonnement ou budget API Mistral requis.'
        : status === 429
          ? 'Trop de demandes IA. Patiente un instant avant de réessayer.'
          : `Mistral API ${response.status}`;
    const error = httpError(status, message);
    error.apiStatus = response.status;
    error.code = details.code;
    error.type = details.type;
    error.apiMessage = details.message;
    throw error;
  }
  return response;
}

export function aiNotice(error) {
  if (error?.statusCode === 402 || error?.apiStatus === 402 || String(error?.code) === '2314' || error?.type === 'billing_no_api_budget_configured') {
    return 'Accès API Mistral impossible : abonnement ou budget API requis. Vérifie la facturation dans ta console Mistral ; génération locale utilisée.';
  }
  if (error?.statusCode === 401 || error?.apiStatus === 401) {
    return 'Clé Mistral invalide ou expirée ; génération locale utilisée.';
  }
  if (error?.statusCode === 429 || error?.apiStatus === 429) {
    return 'Limite de demandes IA atteinte ; génération locale utilisée.';
  }
  if (error?.apiStatus === 404) {
    return 'Modèle Mistral introuvable ; génération locale utilisée.';
  }
  const detail = error?.apiStatus ? `HTTP ${error.apiStatus}` : error?.message || 'erreur inconnue';
  return `IA indisponible (${detail}) ; génération locale utilisée.`;
}
