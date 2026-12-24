import { aiNotice, geminiCloudError, generateAiText, getAiProvider, hasAiKey } from './ai.js';
import { httpError } from './errors.js';

const STOP_WORDS = new Set([
  'les', 'des', 'une', 'un', 'et', 'est', 'dans', 'pour', 'avec', 'vous', 'nous', 'sur', 'aux', 'du', 'au',
  'ce', 'cet', 'cette', 'ces', 'ils', 'elles', 'ont', 'mais', 'como', 'comme', 'tout', 'tous', 'toutes', 'plus',
  'tres', 'comment', 'pourquoi', 'regardez', 'ecoutez', 'ici', 'cela', 'leur', 'leurs', 'entre', 'sans', 'sous',
  'the', 'and', 'for', 'with', 'you', 'your', 'this', 'that', 'from', 'are', 'was', 'were', 'how', 'why',
]);

function cleanText(value) {
  return String(value || '').replace(/\s+/g, ' ').trim();
}

function truncate(value, maxLength) {
  const text = cleanText(value);
  if (text.length <= maxLength) return text;
  const shortened = text.slice(0, maxLength - 1);
  const space = shortened.lastIndexOf(' ');
  return `${space > 20 ? shortened.slice(0, space) : shortened}…`;
}

function keywords(text) {
  const words = cleanText(text)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .match(/[a-z0-9]{3,}/g) || [];
  const unique = [...new Set(words.filter((word) => !STOP_WORDS.has(word) && !/^\d+$/.test(word)))];
  return unique.slice(0, 4).map((word) => `#${word}`);
}

export function createLocalMetadata(excerpt, fallbackTitle = '') {
  const text = cleanText(excerpt);
  if (!text) throw new Error('Extrait requis pour générer le titre, la description et les hashtags.');
  const firstSentence = text.split(/(?<=[.!?])\s+/)[0] || text;
  const title = truncate(cleanText(fallbackTitle) || firstSentence, 100);
  const description = truncate(text, 500);
  const hashtags = [...new Set(['#Shorts', ...keywords(`${text} ${fallbackTitle}`)])].slice(0, 5);
  return { title, description, hashtags };
}

function normalizeHashtags(value, fallback) {
  const values = Array.isArray(value) ? value : String(value || '').split(/\s+/);
  const tags = [];
  const seen = new Set();
  for (const item of values) {
    const tag = cleanText(item)
      .replace(/^#+/, '')
      .replace(/[^\p{L}\p{N}_-]/gu, '')
      .slice(0, 40);
    if (!tag) continue;
    const normalized = `#${tag}`;
    const key = normalized.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    tags.push(normalized);
    if (tags.length === 5) break;
  }
  return tags.length ? tags : fallback;
}

export function normalizeMetadata(raw, excerpt, fallbackTitle = '') {
  const fallback = createLocalMetadata(excerpt, fallbackTitle);
  const source = raw && typeof raw === 'object' ? raw : {};
  return {
    title: truncate(cleanText(source.title) || fallback.title, 100),
    description: truncate(cleanText(source.description) || fallback.description, 1000),
    hashtags: normalizeHashtags(source.hashtags, fallback.hashtags),
  };
}

function parseJsonContent(content) {
  const first = content.indexOf('{');
  const last = content.lastIndexOf('}');
  if (first < 0 || last < 0) throw httpError(502, 'Réponse IA invalide pour les métadonnées.');
  try {
    return JSON.parse(content.slice(first, last + 1));
  } catch {
    throw httpError(502, 'Réponse IA invalide pour les métadonnées.');
  }
}

export async function generateVideoMetadata({ excerpt, fallbackTitle = '', cloudOnly = false } = {}) {
  const local = createLocalMetadata(excerpt, fallbackTitle);
  const provider = cloudOnly ? 'gemini' : getAiProvider();
  if (!hasAiKey(provider)) {
    if (cloudOnly) throw httpError(401, 'Clé API Gemini requise pour générer les métadonnées cloud.');
    return { ...local, mode: 'local', notice: '' };
  }
  try {
    const result = await generateAiText({
      provider,
      automaticModel: cloudOnly,
      system: 'Tu crées les métadonnées d’un Short YouTube à partir de son extrait de transcription. Rédige le titre, la description et les hashtags en français, même si l’extrait est dans une autre langue. Donne un titre accrocheur de 100 caractères maximum, une description courte et engageante, et 3 à 5 hashtags. N’invente pas de faits. Réponds uniquement avec du JSON valide : {"title":"...","description":"...","hashtags":["#..."]}.',
      user: `Extrait :\n${cleanText(excerpt).slice(0, 12000)}`,
      temperature: 0.4,
    });
    const parsed = parseJsonContent(result.text);
    return {
      ...normalizeMetadata(parsed, excerpt, fallbackTitle),
      mode: result.provider,
      provider: result.provider,
      model: result.model,
      notice: '',
    };
  } catch (error) {
    if (cloudOnly) throw geminiCloudError(error);
    return { ...local, mode: 'local', notice: aiNotice(error) };
  }
}

function normalizeBatchClips(clips) {
  if (!Array.isArray(clips) || clips.length < 1 || clips.length > 6) {
    throw httpError(400, 'Sélectionne entre 1 et 6 clips pour les métadonnées groupées.');
  }
  return clips.map((clip, index) => {
    const excerpt = String(clip?.excerpt || clip?.text || '').trim();
    if (!excerpt) throw httpError(400, `Clip ${index + 1} : extrait requis pour générer les métadonnées.`);
    if (excerpt.length > 20000) throw httpError(413, `Clip ${index + 1} : extrait trop long.`);
    return {
      index,
      excerpt,
      fallbackTitle: typeof clip?.fallbackTitle === 'string' ? clip.fallbackTitle.slice(0, 200) : typeof clip?.title === 'string' ? clip.title.slice(0, 200) : '',
    };
  });
}

export async function generateVideoMetadataBatch({ clips = [], cloudOnly = false } = {}) {
  const items = normalizeBatchClips(clips);
  const localResults = items.map((item) => ({
    index: item.index,
    ...createLocalMetadata(item.excerpt, item.fallbackTitle),
    mode: 'local',
    notice: '',
  }));
  const provider = cloudOnly ? 'gemini' : getAiProvider();
  if (!hasAiKey(provider)) {
    if (cloudOnly) throw httpError(401, 'Clé API Gemini requise pour générer les métadonnées cloud.');
    return { results: localResults, mode: 'local', notice: '' };
  }
  try {
    const result = await generateAiText({
      provider,
      automaticModel: cloudOnly,
      system: 'Tu crées les métadonnées de plusieurs Shorts YouTube à partir de leurs transcriptions. Rédige en français. N’invente pas de faits. Réponds uniquement avec du JSON valide : {"items":[{"index":0,"title":"...","description":"...","hashtags":["#..."]}]}. Chaque item doit conserver son index, avoir un titre de 100 caractères maximum, une description courte et 3 à 5 hashtags.',
      user: `Clips :\n${JSON.stringify(items.map((item) => ({ index: item.index, title: item.fallbackTitle, excerpt: item.excerpt.slice(0, 12000) })))}`,
      temperature: 0.4,
    });
    const parsed = parseJsonContent(result.text);
    const rawItems = Array.isArray(parsed.items) ? parsed.items : [];
    if (!rawItems.length) throw httpError(502, 'Réponse IA invalide pour les métadonnées groupées.');
    const results = items.map((item, position) => {
      const raw = rawItems.find((entry) => Number(entry?.index) === item.index) || rawItems[position] || {};
      return {
        index: item.index,
        ...normalizeMetadata(raw, item.excerpt, item.fallbackTitle),
        mode: result.provider,
        provider: result.provider,
        model: result.model,
        notice: '',
      };
    });
    return { results, mode: result.provider, provider: result.provider, model: result.model, notice: '' };
  } catch (error) {
    if (cloudOnly) throw geminiCloudError(error);
    return { results: localResults, mode: 'local', notice: aiNotice(error) };
  }
}
