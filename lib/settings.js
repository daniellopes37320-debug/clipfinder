import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { promisify } from 'node:util';
import { httpError } from './errors.js';

const execFileAsync = promisify(execFile);
const API_KEY_NAME = 'MISTRAL_API_KEY';
const ENCRYPTED_KEY_NAME = 'MISTRAL_API_KEY_ENCRYPTED';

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

export async function loadSettings(filePath, { decrypt = decryptSecret, encrypt = encryptSecret, platform = process.platform } = {}) {
  const settings = await readSettings(filePath);
  let savedKey = null;
  if (typeof settings[ENCRYPTED_KEY_NAME] === 'string' && settings[ENCRYPTED_KEY_NAME]) {
    savedKey = await decrypt(settings[ENCRYPTED_KEY_NAME], platform);
  } else if (typeof settings[API_KEY_NAME] === 'string' && settings[API_KEY_NAME]) {
    savedKey = settings[API_KEY_NAME];
    if (platform === 'win32') {
      const encrypted = await encrypt(savedKey, platform);
      if (!encrypted) throw httpError(500, 'Impossible de migrer la clé vers le stockage protégé.');
      settings[ENCRYPTED_KEY_NAME] = encrypted;
    }
    delete settings[API_KEY_NAME];
    await writeSettingsAtomic(filePath, settings);
  }
  if (savedKey && !process.env[API_KEY_NAME]) process.env[API_KEY_NAME] = savedKey;
  return { configured: Boolean(savedKey || process.env[API_KEY_NAME]), persistent: Boolean(settings[ENCRYPTED_KEY_NAME]) };
}

export async function updateMistralApiKey(filePath, apiKey, { encrypt = encryptSecret, platform = process.platform } = {}) {
  const settings = await readSettings(filePath);
  const nextKey = typeof apiKey === 'string' ? apiKey.trim() : '';
  let persistent = false;
  if (nextKey && platform === 'win32') {
    const encrypted = await encrypt(nextKey, platform);
    if (!encrypted) throw httpError(500, 'Impossible de protéger la clé avant de l’enregistrer.');
    settings[ENCRYPTED_KEY_NAME] = encrypted;
    persistent = true;
  }
  delete settings[API_KEY_NAME];
  if (!nextKey || platform !== 'win32') delete settings[ENCRYPTED_KEY_NAME];
  await writeSettingsAtomic(filePath, settings);
  if (nextKey) process.env[API_KEY_NAME] = nextKey;
  else delete process.env[API_KEY_NAME];
  return { persistent };
}
