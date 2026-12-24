export function httpError(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

export function publicError(error) {
  const statusCode = Number.isInteger(error?.statusCode) ? error.statusCode : 500;
  if (statusCode >= 500 && !error?.publicMessage) return { statusCode, message: 'Erreur interne du serveur.' };
  return { statusCode, message: error?.publicMessage || error?.message || 'Requête invalide.' };
}
