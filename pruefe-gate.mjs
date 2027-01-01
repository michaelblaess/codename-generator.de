#!/usr/bin/env node
/**
 * Livegang-Gate fuer Michaels Webseiten.
 *
 * Prueft den gebauten Stand in dist/ gegen die Regeln aus dem Skill
 * web-specialist. Rueckgabewert 1, sobald eine Bedingung faellt - das Gate ist
 * bewusst hart, eine Liste von Vorsaetzen haette niemand gelesen.
 *
 * Aufruf:
 *   npm run build && node pruefe-gate.mjs
 *
 * Konfiguriert wird ueber web-gate.json neben dieser Datei. Was dort nicht
 * zutrifft, wird unter "ausnahmen" mit Begruendung abgeschaltet - eine
 * Ausnahme ohne Text zaehlt als Verstoss.
 */

import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { resolveTxt } from 'node:dns/promises';

const WURZEL = process.cwd();
const KONFIG_DATEI = join(WURZEL, 'web-gate.json');

// cp1252 bricht an diesen Zeichen. Sie duerfen weder im Markup noch im Text
// stehen, auch nicht in deutscher Doku.
const VERBOTENE_ZEICHEN = [
  ['—', 'Em-Dash'],
  ['–', 'En-Dash'],
  ['„', 'Anfuehrungszeichen unten'],
  ['“', 'Anfuehrungszeichen oben'],
  ['‘', 'einfaches Anfuehrungszeichen'],
  ['’', 'Apostroph typografisch'],
  ['…', 'Ellipsis'],
];

const befunde = [];

function pruefe(name, bestanden, hinweis = '') {
  befunde.push({ name, bestanden, hinweis });
}

function lies(pfad) {
  return readFileSync(pfad, 'utf8');
}

/** Sammelt alle HTML-Dateien unterhalb eines Ordners. */
function htmlDateien(ordner) {
  const gefunden = [];
  for (const eintrag of readdirSync(ordner)) {
    const voll = join(ordner, eintrag);
    if (statSync(voll).isDirectory()) {
      gefunden.push(...htmlDateien(voll));
    } else if (eintrag.endsWith('.html')) {
      gefunden.push(voll);
    }
  }
  return gefunden;
}

/**
 * Loest die HTML-Entities auf, die in Michaels Seiten vorkommen.
 *
 * Noetig, weil Astro das Copyright-Zeichen als &copy; ausliefert und ein
 * Vergleich gegen das Literal sonst falschen Alarm gibt.
 */
function entschaerft(html) {
  // Ein Durchgang: nacheinander ersetzt wuerde aus &amp;nbsp; erst &nbsp; und dann ein Leerzeichen
  const zeichen = { copy: '©', amp: '&', '#38': '&', nbsp: ' ' };
  return html.replace(/&(copy|amp|#38|nbsp);/gi, (_, name) => zeichen[name.toLowerCase()]);
}

/** Zieht den Inhalt des ersten Treffers eines Musters, sonst null. */
function ersterTreffer(html, muster) {
  const treffer = html.match(muster);
  return treffer ? treffer[1].trim() : null;
}

/** Wandelt einen Dateipfad in die Route, unter der die Seite erreichbar ist. */
function route(datei, distPfad) {
  const rel = relative(distPfad, datei).split(sep).join('/');
  return '/' + rel.replace(/index\.html$/, '').replace(/\.html$/, '');
}

async function main() {
  if (!existsSync(KONFIG_DATEI)) {
    console.error('web-gate.json fehlt. Ohne Konfiguration prueft das Gate nichts.');
    return 1;
  }
  const konfig = JSON.parse(lies(KONFIG_DATEI));
  const ausnahmen = konfig.ausnahmen ?? {};
  const distPfad = join(WURZEL, konfig.dist ?? 'dist');

  if (!existsSync(distPfad)) {
    console.error(`${konfig.dist ?? 'dist'} fehlt. Erst bauen, dann pruefen.`);
    return 1;
  }

  const dateien = htmlDateien(distPfad);
  const seiten = dateien.map((datei) => ({
    datei,
    route: route(datei, distPfad),
    html: lies(datei),
  }));

  pruefe('Seiten gebaut', seiten.length > 0, `${seiten.length} HTML-Dateien`);

  // --- Druckdokumente -----------------------------------------------------
  // Eigenstaendige Dokumente (etwa ein Blatt zum Ausdrucken als HTML neben dem
  // PDF) sind keine Seiten im Rahmen der Website. Titel, Beschreibung,
  // kanonische Adresse, Teilervorschau, Rechtslinks und Copyright brauchen sie
  // trotzdem. Was nur fuer Seiten im Rahmen gilt, entfaellt mit Begruendung:
  // Sprachparitaet, hreflang, Hell/Dunkel-Umschalter und Einwilligung.
  // Ein Praefix trifft nur, was darunter liegt, nicht die Seite am Praefix selbst.
  const dokumente = konfig.dokumente ?? null;
  const dokumentPraefixe = dokumente?.praefixe ?? [];
  const istDokument = (r) => dokumentPraefixe.some((p) => r.startsWith(p) && r.length > p.length);
  const rahmenseiten = seiten.filter((s) => !istDokument(s.route));
  // Die Fehlerseite ist sprachneutral und gehoert in keine Sprachzaehlung,
  // ein Druckdokument gibt es nur in einer Sprache.
  const inhaltsseiten = rahmenseiten.filter((s) => !s.route.startsWith('/404'));
  if (dokumente) {
    const anzahl = seiten.length - rahmenseiten.length;
    const begruendet = typeof dokumente.begruendung === 'string' && dokumente.begruendung.length > 10;
    pruefe(
      'Druckdokumente (Ausnahme)',
      begruendet && anzahl > 0,
      begruendet ? `${anzahl} Dateien unter ${dokumentPraefixe.join(', ')} - ${dokumente.begruendung}` : 'Begruendung fehlt',
    );
  }

  // --- Rechtsseiten -------------------------------------------------------
  const rechtsseiten = konfig.rechtsseiten ?? {};
  for (const [sprache, pfade] of Object.entries(rechtsseiten)) {
    for (const pfad of pfade) {
      const da = seiten.some((s) => s.route.replace(/\/$/, '').endsWith(`/${pfad}`));
      pruefe(`Rechtsseite ${sprache}/${pfad}`, da, da ? '' : 'nicht im Build gefunden');
    }
  }

  // Das Telemediengesetz ist im Mai 2024 vom Digitale-Dienste-Gesetz abgeloest
  // worden. Viele Vorlagen im Netz sind veraltet, und einmal geschrieben faellt
  // es niemandem mehr auf.
  const mitTmg = seiten.filter((s) => /\bTMG\b/.test(s.html)).map((s) => s.route);
  pruefe('Kein Verweis auf das TMG (seit 2024 DDG)', mitTmg.length === 0, mitTmg.join(', '));

  // Verlinkt sein muessen sie auch, sonst existieren sie nur formal.
  const alleRechtspfade = Object.values(rechtsseiten).flat();
  const ohneVerweis = seiten.filter(
    (s) => !alleRechtspfade.some((pfad) => s.html.includes(`${pfad}`)),
  );
  pruefe(
    'Rechtsseiten von jeder Seite verlinkt',
    ohneVerweis.length === 0,
    ohneVerweis.map((s) => s.route).join(', '),
  );

  // --- Sprachparitaet -----------------------------------------------------
  const sprachen = Object.entries(konfig.sprachen ?? {});
  if (sprachen.length > 1) {
    const [, hauptPrefix] = sprachen[0];
    const zaehlung = sprachen.map(([kuerzel, prefix]) => {
      const anzahl = inhaltsseiten.filter((s) =>
        prefix ? s.route.startsWith(`/${prefix}/`) : !sprachen.some(([, p]) => p && s.route.startsWith(`/${p}/`)),
      ).length;
      return { kuerzel, anzahl };
    });
    const gleich = new Set(zaehlung.map((z) => z.anzahl)).size === 1;
    pruefe(
      'Sprachparitaet',
      gleich,
      zaehlung.map((z) => `${z.kuerzel}: ${z.anzahl}`).join(', '),
    );
    void hauptPrefix;
  }

  // --- Metadaten je Seite -------------------------------------------------
  const titel = new Map();
  const beschreibungen = new Map();
  const ohneCanonical = [];
  const ohneHreflang = [];
  const ohneXDefault = [];
  const ohneTeiler = [];

  for (const seite of seiten) {
    const t = ersterTreffer(seite.html, /<title>([^<]*)<\/title>/i);
    const d = ersterTreffer(seite.html, /<meta\s+name=["']description["']\s+content=["']([^"']*)["']/i);
    if (t) titel.set(seite.route, entschaerft(t));
    if (d) beschreibungen.set(seite.route, entschaerft(d));
    // Die Fehlerseite wird nicht indexiert und braucht daher weder eine
    // kanonische Adresse noch Sprachverweise.
    if (seite.route.startsWith('/404')) continue;
    if (!/<link[^>]+rel=["']canonical["']/i.test(seite.html)) ohneCanonical.push(seite.route);
    const mehrsprachig = sprachen.length > 1 && !istDokument(seite.route);
    if (mehrsprachig && !/hreflang=/i.test(seite.html)) ohneHreflang.push(seite.route);
    if (mehrsprachig && !/hreflang=["']x-default["']/i.test(seite.html)) {
      ohneXDefault.push(seite.route);
    }
    // Ein geteilter Link ohne og:title und og:image erscheint als nackte
    // Adresse. Geprueft werden beide, weil ein Titel ohne Bild wenig hilft.
    const teiler = /property=["']og:title["']/i.test(seite.html)
      && /property=["']og:image["']/i.test(seite.html);
    if (!teiler) ohneTeiler.push(seite.route);
  }

  // Eindeutig muss je Sprache sein, nicht global. Zwei Sprachfassungen
  // derselben Seite duerfen denselben Titel tragen, zwei deutsche nicht.
  const jeSprache = (karte) =>
    sprachen.map(([kuerzel, prefix]) => {
      const teil = new Map(
        [...karte].filter(([r]) =>
          prefix ? r.startsWith(`/${prefix}/`) : !sprachen.some(([, p]) => p && r.startsWith(`/${p}/`)),
        ),
      );
      return { kuerzel, teil };
    });

  pruefe('Titel auf jeder Seite', titel.size === seiten.length,
    `${titel.size} von ${seiten.length}`);
  for (const { kuerzel, teil } of jeSprache(titel)) {
    pruefe(`Titel eindeutig (${kuerzel})`, new Set(teil.values()).size === teil.size, doppelte(teil));
  }
  pruefe('Beschreibung auf jeder Seite', beschreibungen.size === seiten.length,
    `${beschreibungen.size} von ${seiten.length}`);
  for (const { kuerzel, teil } of jeSprache(beschreibungen)) {
    pruefe(`Beschreibung eindeutig (${kuerzel})`, new Set(teil.values()).size === teil.size, doppelte(teil));
  }
  pruefe('Canonical gesetzt', ohneCanonical.length === 0, ohneCanonical.join(', '));
  if (sprachen.length > 1) {
    pruefe('hreflang gesetzt', ohneHreflang.length === 0, ohneHreflang.join(', '));
    pruefe('hreflang x-default gesetzt', ohneXDefault.length === 0, ohneXDefault.join(', '));

    // Ein hreflang auf eine Seite, die es nicht gibt, meldet die Search Console
    // als 404 - so geschehen bei einem Beitrag ohne Uebersetzung. Der Basispfad
    // (Seite unter einem Unterordner) ergibt sich aus der kanonischen Adresse
    // der Startseite und wird vor dem Vergleich abgezogen.
    const ohneSchraeg = (pfad) => pfad.replace(/\/+$/, '');
    const pfadAus = (adresse) => {
      try {
        return decodeURI(new URL(adresse, 'https://gate.invalid').pathname);
      } catch {
        return adresse;
      }
    };
    const startseite = seiten.find((s) => s.route === '/');
    const startCanonical = startseite
      ? ersterTreffer(startseite.html, /<link[^>]+rel=["']canonical["'][^>]*href=["']([^"']+)["']/i)
      : null;
    const basis = startCanonical ? ohneSchraeg(pfadAus(startCanonical)) : '';
    const vorhanden = new Set(seiten.map((s) => ohneSchraeg(s.route)));
    const toteZiele = [];
    for (const seite of seiten) {
      if (seite.route.startsWith('/404')) continue;
      for (const [verweis] of seite.html.matchAll(/<link[^>]+hreflang=["'][^"']+["'][^>]*>/gi)) {
        const ziel = ersterTreffer(verweis, /href=["']([^"']+)["']/i);
        if (!ziel) continue;
        let pfad = ohneSchraeg(pfadAus(ziel));
        if (basis && (pfad === basis || pfad.startsWith(`${basis}/`))) pfad = pfad.slice(basis.length);
        if (!vorhanden.has(pfad)) toteZiele.push(`${seite.route} -> ${ziel}`);
      }
    }
    pruefe('hreflang-Ziele vorhanden', toteZiele.length === 0, [...new Set(toteZiele)].slice(0, 8).join(', '));
  }
  if (ausnahmen.ogImage) {
    pruefe('Teilervorschau (Ausnahme)', typeof ausnahmen.ogImage === 'string' && ausnahmen.ogImage.length > 10, ausnahmen.ogImage);
  } else {
    pruefe('Teilervorschau (og:title und og:image)', ohneTeiler.length === 0, ohneTeiler.join(', '));
  }

  // --- Interne Verweise ----------------------------------------------------
  // Der Build legt Ordner an, die Seite heisst also /kontakt/. Ein Verweis auf
  // /kontakt beantwortet der Server mit einer Umleitung - jeder Klick und jeder
  // Crawl laeuft dann ueber eine 301, und die Search Console fuehrt die Adresse
  // als "Seite mit Weiterleitung". Gemeldet wird ein Verweis nur, wenn es die
  // Seite mit Schraegstrich wirklich gibt. Dateien (mit Endung) bleiben aussen vor.
  {
    const start = seiten.find((s) => s.route === '/');
    const kanonisch = start
      ? ersterTreffer(start.html, /<link[^>]+rel=["']canonical["'][^>]*href=["']([^"']+)["']/i)
      : null;
    let unterpfad = '';
    try {
      unterpfad = kanonisch ? new URL(kanonisch).pathname.replace(/\/+$/, '') : '';
    } catch {
      unterpfad = '';
    }
    const routen = new Set(seiten.map((s) => s.route));
    const ohneSchluss = new Map();
    for (const seite of seiten) {
      for (const [, ziel] of seite.html.matchAll(/href=["'](\/[^"'#?]*)/g)) {
        let pfad = ziel;
        if (unterpfad && (pfad === unterpfad || pfad.startsWith(`${unterpfad}/`))) pfad = pfad.slice(unterpfad.length) || '/';
        if (pfad.endsWith('/') || pfad.split('/').pop().includes('.')) continue;
        if (routen.has(`${pfad}/`)) ohneSchluss.set(ziel, (ohneSchluss.get(ziel) ?? 0) + 1);
      }
    }
    pruefe(
      'Interne Verweise ohne Umleitung',
      ohneSchluss.size === 0,
      [...ohneSchluss].slice(0, 8).map(([ziel, anzahl]) => `${ziel} (${anzahl}x)`).join(', '),
    );
  }

  // --- Strukturierte Daten -------------------------------------------------
  // Die Startseite jeder Sprache sagt maschinenlesbar, was sie ist (schema.org
  // als JSON-LD). Welcher Typ passt, entscheidet das Projekt: WebApplication
  // fuer ein Werkzeug, WebSite oder Person fuer eine Inhaltsseite. Geprueft
  // wird nur, dass ein Block da ist, sich lesen laesst und einen Typ nennt.
  if (ausnahmen.jsonLd) {
    pruefe('Strukturierte Daten (Ausnahme)', typeof ausnahmen.jsonLd === 'string' && ausnahmen.jsonLd.length > 10, ausnahmen.jsonLd);
  } else {
    const startrouten = sprachen.length > 0
      ? sprachen.map(([, prefix]) => (prefix ? `/${prefix}/` : '/'))
      : ['/'];
    const ohneDaten = startrouten.filter((r) => {
      const start = seiten.find((s) => s.route === r);
      if (!start) return true;
      const bloecke = [...start.html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
      return !bloecke.some(([, text]) => {
        try {
          const daten = JSON.parse(text);
          const eintraege = Array.isArray(daten) ? daten : (daten['@graph'] ?? [daten]);
          return eintraege.some((e) => e && e['@type']);
        } catch {
          return false;
        }
      });
    });
    pruefe('Strukturierte Daten auf der Startseite (JSON-LD)', ohneDaten.length === 0, ohneDaten.join(', '));
  }

  // --- Pflichtbausteine im Markup ----------------------------------------
  // Eine Seite mit nur einer Optik (etwa ein Retro-Design auf Schwarz) schaltet
  // die Pruefung mit Begruendung ab - dieselbe Regel wie bei DMARC.
  if (ausnahmen.themeToggle) {
    pruefe('Hell/Dunkel-Umschalter (Ausnahme)', typeof ausnahmen.themeToggle === 'string' && ausnahmen.themeToggle.length > 10, ausnahmen.themeToggle);
  } else {
    const ohneToggle = rahmenseiten.filter((s) => !s.html.includes(konfig.themeToggleKennung ?? 'data-theme-toggle'));
    pruefe('Hell/Dunkel-Umschalter', ohneToggle.length === 0, ohneToggle.map((s) => s.route).join(', '));
  }

  if (konfig.copyright) {
    // {jahr} steht fuer das laufende Jahr, sonst faellt das Gate jeden 1. Januar
    const kern = konfig.copyright.replace('{jahr}', String(new Date().getFullYear())).slice(0, 24);
    const ohne = seiten.filter((s) => !entschaerft(s.html).includes(kern));
    pruefe('Copyright-Zeile', ohne.length === 0, ohne.map((s) => s.route).join(', '));
  }

  // --- Auslieferung -------------------------------------------------------
  const robots = join(distPfad, 'robots.txt');
  pruefe('robots.txt', existsSync(robots));
  if (existsSync(robots)) {
    pruefe('robots.txt nennt die Sitemap', /sitemap/i.test(lies(robots)));
  }
  pruefe('sitemap', existsSync(join(distPfad, 'sitemap-index.xml')) || existsSync(join(distPfad, 'sitemap.xml')));
  // lastmod sagt der Suchmaschine, wann ein erneuter Besuch lohnt. Geprueft
  // wird, dass JEDER Eintrag eines traegt - ein einzelner reicht nicht, und
  // ein fehlender faellt sonst niemandem auf.
  const sitemapDatei = readdirSync(distPfad).find((d) => /^sitemap-\d+\.xml$/.test(d));
  if (sitemapDatei) {
    const xml = lies(join(distPfad, sitemapDatei));
    const eintraege = (xml.match(/<url>/g) ?? []).length;
    const stempel = (xml.match(/<lastmod>/g) ?? []).length;
    pruefe('sitemap mit lastmod je Seite', eintraege > 0 && stempel === eintraege,
      `${stempel} von ${eintraege} Eintraegen`);
  }
  pruefe('404-Seite', existsSync(join(distPfad, '404.html')));
  const favicon = readdirSync(distPfad).some((d) => d.startsWith('favicon'));
  pruefe('Favicon', favicon);

  // --- Encoding -----------------------------------------------------------
  // Standardmaessig an. Wer die typografischen Zeichen im gerenderten HTML
  // bewusst zulaesst, setzt zeichenpruefung auf false und begruendet es in
  // RECHT.md - die cp1252-Regel der CLAUDE.md zielt auf Dateien, die durch
  // Windows-Werkzeuge laufen, nicht auf UTF-8-deklariertes Markup.
  if (konfig.zeichenpruefung !== false) {
    const mitVerbotenen = [];
    for (const seite of seiten) {
      for (const [zeichen, name] of VERBOTENE_ZEICHEN) {
        if (seite.html.includes(zeichen)) mitVerbotenen.push(`${seite.route} (${name})`);
      }
    }
    pruefe(
      'Keine cp1252-kritischen Zeichen',
      mitVerbotenen.length === 0,
      mitVerbotenen.slice(0, 8).join(', ') + (mitVerbotenen.length > 8 ? ` und ${mitVerbotenen.length - 8} weitere` : ''),
    );
  }

  // --- Einwilligung -------------------------------------------------------
  if (konfig.zaehlung) {
    const ohneBanner = rahmenseiten.filter((s) => !s.html.includes('cookieconsent') && !s.html.includes('data-einwilligung-oeffnen'));
    pruefe('Einwilligung eingebunden', ohneBanner.length === 0, ohneBanner.map((s) => s.route).join(', '));
    pruefe(
      'Einwilligung im Browser geprueft',
      existsSync(join(WURZEL, 'pruefe-einwilligung.mjs')),
      'pruefe-einwilligung.mjs muss zusaetzlich laufen, das Gate sieht nur das Markup',
    );
  }

  // --- Menschliche Gates --------------------------------------------------
  const rechtDatei = join(WURZEL, 'RECHT.md');
  if (!existsSync(rechtDatei)) {
    pruefe('RECHT.md vorhanden', false, 'Bildrechte und Marken kann kein Skript pruefen');
  } else {
    const recht = lies(rechtDatei);
    const offen = (recht.match(/^\s*-\s*\[ \]/gm) ?? []).length;
    pruefe('RECHT.md vollstaendig abgehakt', offen === 0, offen ? `${offen} offene Punkte` : '');
  }

  // --- DMARC --------------------------------------------------------------
  if (konfig.domain && !ausnahmen.dmarc) {
    try {
      const eintraege = await resolveTxt(`_dmarc.${konfig.domain}`);
      const text = eintraege.flat().join('');
      pruefe('DMARC gesetzt', text.includes('v=DMARC1'), text.slice(0, 60));
    } catch {
      pruefe('DMARC gesetzt', false, `kein TXT-Eintrag unter _dmarc.${konfig.domain}`);
    }
  } else if (ausnahmen.dmarc) {
    pruefe('DMARC (Ausnahme)', typeof ausnahmen.dmarc === 'string' && ausnahmen.dmarc.length > 10, ausnahmen.dmarc);
  }

  // --- Ausgabe ------------------------------------------------------------
  const gefallen = befunde.filter((b) => !b.bestanden);
  for (const b of befunde) {
    const marke = b.bestanden ? 'ok  ' : 'FEHL';
    console.log(`${marke} ${b.name}${b.hinweis ? ` - ${b.hinweis}` : ''}`);
  }
  console.log(`\n${befunde.length - gefallen.length} von ${befunde.length} Bedingungen erfüllt.`);
  return gefallen.length === 0 ? 0 : 1;
}

/** Nennt die Werte, die mehrfach vorkommen - fuer Titel und Beschreibungen. */
function doppelte(karte) {
  const zaehler = new Map();
  for (const wert of karte.values()) zaehler.set(wert, (zaehler.get(wert) ?? 0) + 1);
  return [...zaehler.entries()]
    .filter(([, n]) => n > 1)
    .map(([wert, n]) => `"${wert.slice(0, 40)}" ${n}x`)
    .join(', ');
}

main().then((code) => process.exit(code));
