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

export async function mistralFetch(url, options = {}) {
  assertAiRateLimit();
  const response = await fetch(url, options);
  if (response.status === 401) throw httpError(401, 'Clé API Mistral invalide ou expirée.');
  if (!response.ok) throw httpError(502, `Mistral API ${response.status}`);
  return response;
}

export function aiNotice(error) {
  if (error?.statusCode === 401) return 'Clé Mistral invalide ou expirée ; génération locale utilisée.';
  if (error?.statusCode === 429) return 'Limite de demandes IA atteinte ; génération locale utilisée.';
  return `IA indisponible (${error?.message || 'erreur inconnue'}) ; génération locale utilisée.`;
}
