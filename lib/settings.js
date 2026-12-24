import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { promisify } from 'node:util';
import { httpError } from './errors.js';

const execFileAsync = promisify(execFile);
const PROVIDERS = {
  mistral: { environment: 'MISTRAL_API_KEY', encrypted: 'MISTRAL_API_KEY_ENCRYPTED', model: 'MISTRAL_MODEL' },
  gemini: { environment: 'GEMINI_API_KEY', encrypted: 'GEMINI_API_KEY_ENCRYPTED', model: 'GEMINI_MODEL' },
};
const PROVIDER_SETTING = 'AI_PROVIDER';
const MODEL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
const WHISPER_DEFAULTS = {
  WHISPER_COMMAND: 'whisper',
  WHISPER_MODEL: 'base',
  WHISPER_LANGUAGE: '',
  WHISPER_TIMEOUT_MS: '600000',
};
const WHISPER_KEYS = Object.keys(WHISPER_DEFAULTS);
let settingsMutation = Promise.resolve();

function serializeSettingsMutation(operation) {
  const result = settingsMutation.then(operation, operation);
  settingsMutation = result.catch(() => {});
  return result;
}

async function readSettings(filePath) {
  try {
    const data = JSON.parse(await fs.readFile(filePath, 'utf8'));
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Format invalide');
    return data;
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw httpError(500, 'Les réglages locaux sont illisibles.');
  }
}

async function writeSettingsAtomic(filePath, settings) {
  await fs.mkdir(path.dirname(filePath), { recursive: true });
  const temporaryPath = path.join(path.dirname(filePath), `.${path.basename(filePath)}.${randomBytes(6).toString('hex')}.tmp`);
  try {
    await fs.writeFile(temporaryPath, `${JSON.stringify(settings, null, 2)}\n`, { encoding: 'utf8', flags: 'wx', mode: 0o600 });
    if (process.platform !== 'win32') await fs.chmod(temporaryPath, 0o600);
    await fs.rename(temporaryPath, filePath);
  } catch (error) {
    await fs.unlink(temporaryPath).catch(() => {});
    throw httpError(500, 'Impossible d’enregistrer les réglages locaux.');
  }
}

async function encryptSecret(value, platform) {
  if (platform !== 'win32') return null;
  try {
    const { stdout } = await execFileAsync('powershell', [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      '$secure = ConvertTo-SecureString -String $env:CLIPFINDER_SECRET -AsPlainText -Force; $secure | ConvertFrom-SecureString',
    ], {
      env: { ...process.env, CLIPFINDER_SECRET: value },
      timeout: 10000,
      maxBuffer: 1024 * 1024,
    });
    return stdout.trim() || null;
  } catch {
    throw httpError(500, 'Impossible de chiffrer la clé avec la protection Windows du compte utilisateur.');
  }
}

async function decryptSecret(value, platform) {
  if (platform !== 'win32') return null;
  try {
    const { stdout } = await execFileAsync('powershell', [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      '$secure = ConvertTo-SecureString -String $env:CLIPFINDER_ENCRYPTED; [System.Net.NetworkCredential]::new("", $secure).Password',
    ], {
      env: { ...process.env, CLIPFINDER_ENCRYPTED: value },
      timeout: 10000,
      maxBuffer: 1024 * 1024,
    });
    return stdout.trim() || null;
  } catch {
    throw httpError(500, 'Impossible de déchiffrer la clé avec la protection Windows du compte utilisateur.');
  }
}

async function readProviderKey(filePath, settings, provider, { decrypt, encrypt, platform }) {
  const config = PROVIDERS[provider];
  let value = null;
  let changed = false;
  if (typeof settings[config.encrypted] === 'string' && settings[config.encrypted]) {
    value = await decrypt(settings[config.encrypted], platform);
  } else if (typeof settings[config.environment] === 'string' && settings[config.environment]) {
    value = settings[config.environment];
    if (platform === 'win32') {
      const encrypted = await encrypt(value, platform);
      if (!encrypted) throw httpError(500, 'Impossible de migrer la clé vers le stockage protégé.');
      settings[config.encrypted] = encrypted;
    }
    delete settings[config.environment];
    changed = true;
  }
  return { value, changed };
}

export async function loadSettings(filePath, { decrypt = decryptSecret, encrypt = encryptSecret, platform = process.platform } = {}) {
  const settings = await readSettings(filePath);
  const mistral = await readProviderKey(filePath, settings, 'mistral', { decrypt, encrypt, platform });
  const gemini = await readProviderKey(filePath, settings, 'gemini', { decrypt, encrypt, platform });
  if (mistral.changed || gemini.changed) await writeSettingsAtomic(filePath, settings);
  for (const [provider, result] of [['mistral', mistral], ['gemini', gemini]]) {
    const environment = PROVIDERS[provider].environment;
    if (result.value && !process.env[environment]) process.env[environment] = result.value;
  }
  for (const config of Object.values(PROVIDERS)) {
    const savedModel = settings[config.model];
    if (typeof savedModel === 'string' && MODEL_PATTERN.test(savedModel.trim()) && !process.env[config.model]) {
      process.env[config.model] = savedModel.trim();
    }
  }
  const storedProvider = settings[PROVIDER_SETTING];
  if (Object.hasOwn(PROVIDERS, storedProvider) && !process.env[PROVIDER_SETTING]) {
    process.env[PROVIDER_SETTING] = storedProvider;
  } else if (!process.env[PROVIDER_SETTING]) {
    process.env[PROVIDER_SETTING] = process.env.GEMINI_API_KEY && !process.env.MISTRAL_API_KEY ? 'gemini' : 'mistral';
  }
  for (const key of WHISPER_KEYS) {
    if (typeof settings[key] === 'string' && process.env[key] === undefined) process.env[key] = settings[key];
  }
  return {
    configured: Boolean(process.env.MISTRAL_API_KEY || process.env.GEMINI_API_KEY),
    persistent: Boolean(settings[PROVIDERS.mistral.encrypted] || settings[PROVIDERS.gemini.encrypted]),
    provider: process.env[PROVIDER_SETTING],
  };
}

async function updateProviderKey(filePath, provider, apiKey, { encrypt = encryptSecret, platform = process.platform } = {}) {
  if (!Object.hasOwn(PROVIDERS, provider)) throw httpError(400, 'Fournisseur IA invalide.');
  const config = PROVIDERS[provider];
  const settings = await readSettings(filePath);
  const nextKey = typeof apiKey === 'string' ? apiKey.trim() : '';
  let persistent = false;
  if (nextKey && platform === 'win32') {
    const encrypted = await encrypt(nextKey, platform);
    if (!encrypted) throw httpError(500, 'Impossible de protéger la clé avant de l’enregistrer.');
    settings[config.encrypted] = encrypted;
    persistent = true;
  }
  delete settings[config.environment];
  if (!nextKey || platform !== 'win32') delete settings[config.encrypted];
  await writeSettingsAtomic(filePath, settings);
  if (nextKey) process.env[config.environment] = nextKey;
  else delete process.env[config.environment];
  return { persistent };
}

export async function updateMistralApiKey(filePath, apiKey, options = {}) {
  return serializeSettingsMutation(() => updateProviderKey(filePath, 'mistral', apiKey, options));
}

export async function updateGeminiApiKey(filePath, apiKey, options = {}) {
  return serializeSettingsMutation(() => updateProviderKey(filePath, 'gemini', apiKey, options));
}

export async function setAiProvider(filePath, provider) {
  return serializeSettingsMutation(async () => {
    if (!Object.hasOwn(PROVIDERS, provider)) throw httpError(400, 'Fournisseur IA invalide.');
    const settings = await readSettings(filePath);
    settings[PROVIDER_SETTING] = provider;
    await writeSettingsAtomic(filePath, settings);
    process.env[PROVIDER_SETTING] = provider;
    return { provider };
  });
}

export async function setAiModel(filePath, provider, model) {
  return serializeSettingsMutation(async () => {
    if (!Object.hasOwn(PROVIDERS, provider)) throw httpError(400, 'Fournisseur IA invalide.');
    const config = PROVIDERS[provider];
    const nextModel = typeof model === 'string' ? model.trim() : '';
    if (!MODEL_PATTERN.test(nextModel)) throw httpError(400, 'Nom de modèle IA invalide.');
    const settings = await readSettings(filePath);
    settings[config.model] = nextModel;
    await writeSettingsAtomic(filePath, settings);
    process.env[config.model] = nextModel;
    return { provider, model: nextModel };
  });
}

export function getWhisperSettings() {
  const timeout = Number(process.env.WHISPER_TIMEOUT_MS);
  return {
    command: process.env.WHISPER_COMMAND || WHISPER_DEFAULTS.WHISPER_COMMAND,
    model: process.env.WHISPER_MODEL || WHISPER_DEFAULTS.WHISPER_MODEL,
    language: process.env.WHISPER_LANGUAGE || '',
    timeoutMs: timeout > 0 ? timeout : Number(WHISPER_DEFAULTS.WHISPER_TIMEOUT_MS),
  };
}

const SECRET_SETTING_PATTERN = /(?:API_?KEY|SECRET|TOKEN|PASSWORD)/i;
const SAFE_SETTING_KEY_PATTERN = /^[A-Z][A-Z0-9_]{0,99}$/;
const UNSAFE_SETTING_KEYS = new Set(['__PROTO__', 'PROTOTYPE', 'CONSTRUCTOR']);

export function sanitizeSettingsForBackup(settings) {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return {};
  return Object.fromEntries(Object.entries(settings).filter(([key, value]) => (
    SAFE_SETTING_KEY_PATTERN.test(key)
    && !UNSAFE_SETTING_KEYS.has(key)
    && !SECRET_SETTING_PATTERN.test(key)
    && (value === null || ['string', 'number', 'boolean'].includes(typeof value))
  )));
}

export async function restoreSettings(filePath, incoming) {
  if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) throw httpError(400, 'Réglages de sauvegarde invalides.');
  return serializeSettingsMutation(async () => {
    const current = await readSettings(filePath);
    const restored = { ...current };
    for (const [key, value] of Object.entries(sanitizeSettingsForBackup(incoming))) {
      restored[key] = value;
    }
    await writeSettingsAtomic(filePath, restored);
    for (const key of ['AI_PROVIDER', 'MISTRAL_MODEL', 'GEMINI_MODEL', 'WHISPER_COMMAND', 'WHISPER_MODEL', 'WHISPER_LANGUAGE', 'WHISPER_TIMEOUT_MS']) {
      if (typeof restored[key] === 'string') process.env[key] = restored[key];
    }
    return { restored: sanitizeSettingsForBackup(restored) };
  });
}

export async function setWhisperSettings(filePath, values = {}) {
  return serializeSettingsMutation(async () => {
    if (!values || typeof values !== 'object' || Array.isArray(values)) throw httpError(400, 'Réglages Whisper invalides.');
    const aliases = {
      command: 'WHISPER_COMMAND',
      model: 'WHISPER_MODEL',
      language: 'WHISPER_LANGUAGE',
      timeoutMs: 'WHISPER_TIMEOUT_MS',
      WHISPER_COMMAND: 'WHISPER_COMMAND',
      WHISPER_MODEL: 'WHISPER_MODEL',
      WHISPER_LANGUAGE: 'WHISPER_LANGUAGE',
      WHISPER_TIMEOUT_MS: 'WHISPER_TIMEOUT_MS',
    };
    const updates = {};
    for (const [inputKey, key] of Object.entries(aliases)) {
      if (updates[key] !== undefined || (!Object.hasOwn(values, inputKey) && !Object.hasOwn(values, key))) continue;
      const raw = Object.hasOwn(values, inputKey) ? values[inputKey] : values[key];
      if (key === 'WHISPER_TIMEOUT_MS') {
        const timeout = Number(raw);
        if (!Number.isInteger(timeout) || timeout < 1000 || timeout > 600000) throw httpError(400, 'Délai Whisper invalide.');
        updates[key] = String(timeout);
        continue;
      }
      const text = String(raw ?? '').trim();
      if (/[\0\r\n]/.test(text) || text.length > 500 || (key !== 'WHISPER_LANGUAGE' && !text)) {
        throw httpError(400, 'Réglages Whisper invalides.');
      }
      if (key === 'WHISPER_LANGUAGE' && text && !/^[A-Za-z]{2,10}$/.test(text)) throw httpError(400, 'Langue Whisper invalide.');
      updates[key] = text;
    }
    if (!Object.keys(updates).length) throw httpError(400, 'Aucun réglage Whisper à enregistrer.');
    const settings = await readSettings(filePath);
    Object.assign(settings, updates);
    await writeSettingsAtomic(filePath, settings);
    for (const [key, value] of Object.entries(updates)) process.env[key] = value;
    return { whisper: getWhisperSettings() };
  });
}
