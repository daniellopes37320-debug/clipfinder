import test from 'node:test';
import assert from 'node:assert/strict';
import { createSubtitleFiles, formatSubtitles, parseSubtitle, subtitlesForClip } from '../lib/subtitles.js';

const SRT = `1\n00:00:00,000 --> 00:00:02,500\nBonjour <b>monde</b>\n\n2\n00:00:03,000 --> 00:00:05,000\nDeuxième ligne\nsur deux lignes\n`;
const VTT = `WEBVTT\n\n00:00:01.000 --> 00:00:04.000 align:start\nPremière cue\n\n00:00:05.000 --> 00:00:07.000\nDeuxième cue\n`;

test('SRT et VTT sont analysés avec leurs temps et leur texte', () => {
  const srt = parseSubtitle(SRT);
  assert.equal(srt.length, 2);
  assert.equal(srt[0].text, 'Bonjour monde');
  assert.equal(srt[1].start, 3);
  assert.equal(srt[1].text, 'Deuxième ligne sur deux lignes');
  const vtt = parseSubtitle(VTT);
  assert.equal(vtt.length, 2);
  assert.equal(vtt[0].start, 1);
  assert.equal(vtt[1].dur, 2);
});

test('les sous-titres sont formatés en SRT et VTT valides', () => {
  const segments = [{ start: 0, dur: 2.5, text: 'Bonjour' }];
  const srt = formatSubtitles(segments, 'srt');
  assert.match(srt, /00:00:00,000 --> 00:00:02,500/);
  assert.match(srt, /1\n/);
  const vtt = formatSubtitles(segments, 'vtt');
  assert.match(vtt, /^WEBVTT/);
  assert.match(vtt, /00:00:00\.000 --> 00:00:02\.500/);
  assert.deepEqual(parseSubtitle(vtt), [{ start: 0, dur: 2.5, text: 'Bonjour' }]);
});

test('les fichiers de sous-titres sont relatifs à chaque clip', () => {
  const files = createSubtitleFiles({
    id: 'a'.repeat(32),
    clips: [{ start: 20, end: 25, text: 'Un deux trois quatre cinq six sept huit neuf dix onze douze treize' }],
  }, 'srt');
  assert.equal(files.length, 1);
  assert.match(files[0].name, /clip-1\.srt$/);
  assert.match(files[0].content, /00:00:00,000/);
  assert.ok(files[0].content.length > 0);
  assert.equal(subtitlesForClip({ start: 20, end: 25, text: 'Bonjour' }, 'srt')[0].start, 0);
});

test('les cues d’origine sont conservés avec des temps relatifs au clip', () => {
  const [file] = createSubtitleFiles({
    id: 'a'.repeat(32),
    clips: [{ start: 20, end: 25, segments: [{ start: 20, dur: 2, text: 'Cue exact' }] }],
  }, 'srt');
  assert.match(file.content, /00:00:00,000 --> 00:00:02,000/);
  assert.match(file.content, /Cue exact/);
});
