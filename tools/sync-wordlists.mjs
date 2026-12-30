/**
 * Zieht die Wortlisten aus dem Python-Repo und schreibt sie als JSON nach
 * src/data/. Das YAML im Python-Repo bleibt die einzige Quelle - hier wird
 * nichts von Hand gepflegt.
 *
 * Dazu kommen die gemeinsamen Testvektoren (tests/vectors/*.json). Sie werden
 * unveraendert kopiert, damit Python und TypeScript gegen dieselbe Datei laufen.
 *
 * Aufruf:  npm run daten [-- <pfad-zum-python-repo>]
 */
import { copyFileSync, readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname, basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const HIER = dirname(fileURLToPath(import.meta.url));
const ZIEL = resolve(HIER, '..', 'src', 'data');
const ZIEL_VEKTOREN = resolve(HIER, '..', 'tests', 'vectors');

// Fallback: das Python-Repo liegt als Geschwister-Ordner daneben.
const PYTHON_REPO = resolve(process.argv[2] ?? join(HIER, '..', '..', 'codename-generator'));
const QUELLE = resolve(PYTHON_REPO, 'src', 'codename_generator', 'data');
const QUELLE_VEKTOREN = resolve(PYTHON_REPO, 'tests', 'vectors');

const GENUS = new Set(['m', 'f', 'n', 'p']);

/** Zerlegt "Falke|m" in Wort und Genus. Ohne Marker bleibt das Genus leer. */
function splitGender(eintrag) {
  const index = String(eintrag).indexOf('|');
  if (index < 0) return [String(eintrag).trim(), ''];
  const wort = String(eintrag).slice(0, index).trim();
  const marker = String(eintrag).slice(index + 1).trim().toLowerCase();
  return [wort, GENUS.has(marker) ? marker : ''];
}

function vereinige(eigene, felder) {
  const genus = new Map(eigene);
  for (const [, paare] of felder) for (const [wort, g] of paare) genus.set(wort, genus.get(wort) || g);
  return [...genus];
}

/** Liest eine Wortlisten-YAML und bringt sie in die Form, die der Generator erwartet. */
function leseListe(pfad, sprache) {
  const daten = parse(readFileSync(pfad, 'utf8'));
  const felder = Object.entries(daten.fields ?? {}).map(([name, eintraege]) => [name, eintraege.map(splitGender)]);
  // Wortfelder: `words` ist die Vereinigung, jedes Wort einmal, das Genus vom
  // ersten Eintrag, der eines nennt - wie _parse_fields in wordlist.py.
  const paare = felder.length === 0 ? (daten.words ?? []).map(splitGender) : vereinige((daten.words ?? []).map(splitGender), felder);
  const genders = paare.map(([, g]) => g);
  return {
    slug: basename(pfad, '.yaml'),
    name: String(daten.name ?? basename(pfad, '.yaml')),
    description: String(daten.description ?? ''),
    words: paare.map(([w]) => w),
    genders: genders.some(Boolean) ? genders : [],
    adjectives: daten.adjectives ?? [],
    verbs: daten.verbs ?? [],
    patterns: daten.patterns ?? [],
    mutate: daten.mutate ?? true,
    defaultMutation: typeof daten.default_mutation === 'number' ? daten.default_mutation : null,
    language: String(daten.language ?? sprache ?? 'en'),
    // Nur die Zusatzlisten tragen Toene - die Themes bleiben ohne das Feld.
    ...(daten.tones ? { tones: daten.tones } : {}),
    // Nur Themes mit Wortfeldern, Endungen oder Warnliste tragen diese Felder.
    ...(felder.length > 0
      ? { fields: Object.fromEntries(felder.map(([name, p]) => [name, [...new Set(p.map(([w]) => w))]])) }
      : {}),
    ...(daten.suffixes ? { suffixes: daten.suffixes.map(String) } : {}),
    ...(daten.overused ? { overused: daten.overused.map(String) } : {}),
  };
}

function yamlDateien(ordner) {
  return readdirSync(ordner)
    .filter((f) => f.endsWith('.yaml'))
    .sort()
    .map((f) => join(ordner, f));
}

if (!existsSync(QUELLE)) {
  console.error(`Quelle nicht gefunden: ${QUELLE}`);
  console.error('Aufruf: npm run daten -- <pfad-zum-python-repo>');
  process.exit(1);
}

const themes = yamlDateien(join(QUELLE, 'themes')).map((p) => leseListe(p));

const modifiers = {};
for (const sprache of readdirSync(join(QUELLE, 'modifiers')).sort()) {
  const ordner = join(QUELLE, 'modifiers', sprache);
  modifiers[sprache] = Object.fromEntries(
    yamlDateien(ordner).map((p) => [basename(p, '.yaml'), leseListe(p, sprache)]),
  );
}

mkdirSync(ZIEL, { recursive: true });
writeFileSync(join(ZIEL, 'themes.json'), `${JSON.stringify(themes, null, 2)}\n`, 'utf8');
writeFileSync(join(ZIEL, 'modifiers.json'), `${JSON.stringify(modifiers, null, 2)}\n`, 'utf8');

if (!existsSync(QUELLE_VEKTOREN)) {
  console.error(`Testvektoren nicht gefunden: ${QUELLE_VEKTOREN}`);
  process.exit(1);
}
mkdirSync(ZIEL_VEKTOREN, { recursive: true });
const vektoren = readdirSync(QUELLE_VEKTOREN).filter((f) => f.endsWith('.json')).sort();
for (const datei of vektoren) {
  copyFileSync(join(QUELLE_VEKTOREN, datei), join(ZIEL_VEKTOREN, datei));
}

const woerter = themes.reduce((summe, t) => summe + t.words.length, 0);
console.log(`${themes.length} Themes (${woerter} Woerter), Sprachen: ${Object.keys(modifiers).join(', ')}`);
