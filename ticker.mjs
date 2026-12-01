// Tischtennis-Ticker: Push-Nachrichten (ntfy) bei neuen Spielständen auf mytischtennis.de
//
// Spiele kommen über einen ntfy-Eingabekanal herein (Link zum Spielbericht schicken/teilen).
// Befehle im Eingabekanal:  <Link>  |  stopp <Link>  |  stopp alle  |  liste
// Die Liste liegt in spiele.json. Der Ticker fragt ein Spiel erst ab kurz vor Spielbeginn ab.
//
// Aufruf:
//   node ticker.mjs                 läuft, bis gerade kein Spiel ansteht (für GitHub Actions)
//   node ticker.mjs --dauerhaft     läuft immer weiter (für den eigenen PC)
//   node ticker.mjs --nur-spiele    keine Nachricht pro Satz, nur bei Spielende eines Einzels/Doppels
//   node ticker.mjs --dauer 320     spätestens nach 320 Minuten beenden (Standard 330)
//
// Kanäle: Umgebungsvariablen NTFY_TOPIC / NTFY_EINGABE oder Dateien kanal.txt / eingabe.txt (nicht im Repo).

import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';

const INTERVALL_SEK = 60;          // Abfrage-Abstand je Spiel – bitte nicht kleiner machen
const VORLAUF_MIN = 15;            // so viele Minuten vor Spielbeginn mit dem Abfragen anfangen
const AUFGEBEN_STUNDEN = 10;       // Spiel ohne Ergebnis so lange nach Beginn aus der Liste nehmen

const datei = n => new URL(`./${n}`, import.meta.url);
const lies = n => { try { return readFileSync(datei(n), 'utf8').trim(); } catch { return ''; } };
const NTFY_TOPIC = (process.env.NTFY_TOPIC || lies('kanal.txt')).trim();
const NTFY_EINGABE = (process.env.NTFY_EINGABE || lies('eingabe.txt')).trim();
if (!NTFY_TOPIC || !NTFY_EINGABE) {
  console.log('Kanäle fehlen: NTFY_TOPIC und NTFY_EINGABE setzen oder kanal.txt / eingabe.txt anlegen.');
  process.exit(1);
}

const args = process.argv.slice(2);
const dauerhaft = args.includes('--dauerhaft');
const nurSpiele = args.includes('--nur-spiele');
const dauerMin = Number(args[args.indexOf('--dauer') + 1]) || 330;
const ende = dauerhaft ? Infinity : Date.now() + dauerMin * 60e3;

const ROUTE_ID = 'routes/click-tt+/$association+/$season+/$type+/$groupname.gruppe.$urlid+/spielbericht.$meeting_id.$meeting_name';
const LINK_RE = /https?:\/\/(?:www\.)?mytischtennis\.de\/click-tt\/[^\s"'<>]*\/spielbericht\/(\d+)[^\s"'<>]*/g;

const zeit = () => new Date().toLocaleTimeString('de-DE', { timeZone: 'Europe/Berlin' });
const log = t => console.log(`[${zeit()}] ${t}`);
const pause = s => new Promise(r => setTimeout(r, s * 1000));
const wann = iso => new Date(iso).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) + ' Uhr';

// ---------- nur ein Ticker gleichzeitig (sonst kämen Nachrichten doppelt) ----------
{
  const alt = Number(lies('ticker.pid'));
  let laeuft = false;
  if (alt && alt !== process.pid) { try { process.kill(alt, 0); laeuft = true; } catch {} }
  if (laeuft) { console.log(`Der Ticker läuft bereits (Prozess ${alt}). Dieser Start wird beendet.`); process.exit(0); }
  writeFileSync(datei('ticker.pid'), String(process.pid));
  process.on('exit', () => { try { if (lies('ticker.pid') === String(process.pid)) unlinkSync(datei('ticker.pid')); } catch {} });
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGBREAK']) process.on(sig, () => process.exit(0));
}

// ---------- Zustand ----------
let zustand;
try { zustand = JSON.parse(readFileSync(datei('spiele.json'), 'utf8')); } catch { zustand = {}; }
zustand.spiele ??= [];
zustand.erledigteEingaben ??= [];
let geaendert = false;
const speichern = () => { if (geaendert) { writeFileSync(datei('spiele.json'), JSON.stringify(zustand, null, 2) + '\n'); geaendert = false; } };

// ---------- ntfy ----------
async function push(title, message, { tags = [], priority = 3, click } = {}) {
  try {
    const r = await fetch('https://ntfy.sh/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ topic: NTFY_TOPIC, title, message, tags, priority, ...(click ? { click } : {}) }),
    });
    if (!r.ok) log(`ntfy-Fehler ${r.status}`);
  } catch (e) { log(`ntfy nicht erreichbar: ${e.message}`); }
}

async function holeEingaben() {
  const r = await fetch(`https://ntfy.sh/${encodeURIComponent(NTFY_EINGABE)}/json?poll=1&since=all`);
  if (!r.ok) throw new Error(`ntfy-Eingabe HTTP ${r.status}`);
  return (await r.text()).split('\n').filter(Boolean).map(z => JSON.parse(z)).filter(m => m.event === 'message');
}

// ---------- mytischtennis ----------
class BotSperre extends Error {}
async function holeBericht(url) {
  const u = new URL(url);
  u.search = ''; u.hash = '';
  u.searchParams.set('_data', ROUTE_ID);
  const r = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0 (privater Spielstand-Ticker)', 'Accept': 'application/json' } });
  const typ = r.headers.get('content-type') || '';
  if (r.status === 403 || r.status === 429 || !typ.includes('json')) throw new BotSperre(`HTTP ${r.status}, ${typ || 'kein Typ'}`);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const d = await r.json();
  if (!d?.meetingReport?.match) throw new BotSperre('unerwartete Antwort');
  return d.meetingReport;
}

const nachname = p => p ? p.lastname : '?';
const spieler = (m, seite) => m.game_type === 'double'
  ? `${nachname(m[`mm_player${seite}1`])}/${nachname(m[`mm_player${seite}2`])}`
  : nachname(m[`mm_player${seite}1`]);
const saetze = m => [1, 2, 3, 4, 5].map(i => [m[`set${i}_home`], m[`set${i}_guest`]]).filter(([h, g]) => h || g).map(([h, g]) => `${h}:${g}`);
// Live-Daten haben winner_is_home, der fertige Spielbericht nur matches_home/matches_guest (1:0 bzw. 0:1)
const heimGewinnt = m => typeof m.winner_is_home === 'boolean' ? m.winner_is_home : m.matches_home > m.matches_guest;
const entschieden = m => typeof m.winner_is_home === 'boolean' || (m.matches_home || 0) + (m.matches_guest || 0) > 0;
const paarungName = s => `${s.heim} – ${s.gast}`;

// ---------- Eingabe verarbeiten ----------
async function verarbeiteEingaben() {
  let nachrichten;
  try { nachrichten = await holeEingaben(); } catch (e) { log(e.message); return; }
  const erledigt = new Set(zustand.erledigteEingaben.map(e => e.id));
  for (const n of nachrichten) {
    if (erledigt.has(n.id)) continue;
    zustand.erledigteEingaben.push({ id: n.id, time: n.time });
    geaendert = true;
    const text = `${n.title || ''} ${n.message || ''}`.trim();
    const links = [...text.matchAll(LINK_RE)].map(t => ({ url: t[0], id: t[1] }));
    const befehl = text.toLowerCase();

    if (befehl.startsWith('liste')) {
      const zeilen = zustand.spiele.map(s => `• ${paarungName(s)} (${s.start ? wann(s.start) : 'Zeit unbekannt'})`);
      await push('Beobachtete Spiele', zeilen.length ? zeilen.join('\n') : 'Keine Spiele in der Liste.', { tags: ['clipboard'] });
    } else if (befehl.startsWith('stop')) {
      if (befehl.includes('alle')) {
        const anzahl = zustand.spiele.length;
        zustand.spiele = [];
        await push('Liste geleert', `${anzahl} Spiel(e) entfernt.`, { tags: ['wastebasket'] });
      } else {
        for (const l of links) {
          const s = zustand.spiele.find(x => x.id === l.id);
          zustand.spiele = zustand.spiele.filter(x => x.id !== l.id);
          await push('Spiel entfernt', s ? paarungName(s) : 'Dieses Spiel war nicht in der Liste.', { tags: ['wastebasket'] });
        }
      }
    } else if (links.length) {
      for (const l of links) {
        if (zustand.spiele.some(x => x.id === l.id)) { await push('Schon in der Liste', l.url, { tags: ['information_source'] }); continue; }
        const s = { id: l.id, url: l.url, heim: '?', gast: '?', start: null, stand: null, hinzugefuegt: new Date().toISOString() };
        try {
          const b = await holeBericht(l.url);
          Object.assign(s, { heim: b.team_home, gast: b.team_guest, start: b.start_date });
        } catch (e) { log(`Spiel ${l.id}: Daten noch nicht abrufbar (${e.message})`); }
        zustand.spiele.push(s);
        await push('Spiel hinzugefügt', `${paarungName(s)}\n${s.start ? wann(s.start) : 'Anfangszeit wird später ermittelt'}`, { tags: ['ping_pong'], click: s.url });
      }
    } else {
      await push('Nicht verstanden', 'Schick einen Link zu einem Spielbericht auf mytischtennis.de.\nAußerdem: „liste“, „stopp <Link>“, „stopp alle“.', { tags: ['question'] });
    }
    log(`Eingabe verarbeitet: ${text.slice(0, 80)}`);
  }
  // Nur Einträge der letzten 2 Tage behalten (ntfy hebt Nachrichten ohnehin nur 12 h auf)
  const grenze = Date.now() / 1000 - 2 * 86400;
  const vorher = zustand.erledigteEingaben.length;
  zustand.erledigteEingaben = zustand.erledigteEingaben.filter(e => e.time > grenze);
  if (zustand.erledigteEingaben.length !== vorher) geaendert = true;
}

// ---------- ein Spiel abfragen ----------
async function pruefeSpiel(s) {
  const b = await holeBericht(s.url);
  if (s.heim === '?' || !s.start) { Object.assign(s, { heim: b.team_home, gast: b.team_guest, start: b.start_date }); geaendert = true; }
  const titel = `${b.team_home} ${b.matches_home}:${b.matches_guest} ${b.team_guest}`;
  const jetzt = Object.fromEntries(b.match.map(m => [m.match_name, [m.sets_home, m.sets_guest, entschieden(m)]]));

  if (s.stand) {
    for (const m of b.match) {
      const a = s.stand[m.match_name];
      if (!a) continue;
      const paarung = `${m.match_name} ${spieler(m, 1)} – ${spieler(m, 2)}`;
      if (entschieden(m) && !a[2]) {
        const sieger = heimGewinnt(m) ? spieler(m, 1) : spieler(m, 2);
        await push(titel, `${paarung}: ${sieger} gewinnt ${m.sets_home}:${m.sets_guest} (${saetze(m).join(', ')})`, { tags: ['white_check_mark'], priority: 4, click: s.url });
        log(`Spiel beendet: ${paarung} ${m.sets_home}:${m.sets_guest}`);
      } else if (!nurSpiele && !entschieden(m) && (m.sets_home !== a[0] || m.sets_guest !== a[1])) {
        const letzter = saetze(m).slice(0, m.sets_home + m.sets_guest).pop() || '';
        await push(titel, `${paarung}: Satz ${letzter} → Sätze ${m.sets_home}:${m.sets_guest}`, { tags: ['ping_pong'], priority: 2, click: s.url });
        log(`Satz: ${paarung} ${m.sets_home}:${m.sets_guest}`);
      }
    }
  } else {
    log(`Beobachtung beginnt: ${titel}`);
  }
  if (JSON.stringify(jetzt) !== JSON.stringify(s.stand)) { s.stand = jetzt; geaendert = true; }

  // Begegnung beendet? (Endzeit gesetzt, alles entschieden oder mehr als die Hälfte der Spiele gewonnen)
  const anzahl = b.match.length;
  const fertig = b.end_date || b.match.every(entschieden) || b.matches_home > anzahl / 2 || b.matches_guest > anzahl / 2;
  if (fertig) {
    await push(`Endstand: ${titel}`, `Sätze ${b.sets_home}:${b.sets_guest}, Bälle ${b.games_home}:${b.games_guest}`, { tags: ['trophy'], priority: 5, click: s.url });
    log(`Begegnung beendet: ${titel}`);
    return true;
  }
  return false;
}

// ---------- Hauptschleife ----------
let fehlerInFolge = 0, sperreGemeldet = false;
log(`Ticker läuft${dauerhaft ? ' dauerhaft' : ''}. ${zustand.spiele.length} Spiel(e) in der Liste.`);

while (Date.now() < ende) {
  await verarbeiteEingaben();

  const jetzt = Date.now();
  const faellig = zustand.spiele.filter(s => !s.start || new Date(s.start).getTime() - jetzt <= VORLAUF_MIN * 60e3);
  let gesperrt = false;
  for (const s of faellig) {
    try {
      if (await pruefeSpiel(s)) { zustand.spiele = zustand.spiele.filter(x => x !== s); geaendert = true; }
      fehlerInFolge = 0; sperreGemeldet = false;
    } catch (e) {
      log(`Abfrage ${s.id} fehlgeschlagen: ${e.message}`);
      if (e instanceof BotSperre) gesperrt = true;
    }
    const bezug = new Date(s.start || s.hinzugefuegt).getTime() + (s.start ? 0 : 14 * 3600e3);
    if (jetzt - bezug > AUFGEBEN_STUNDEN * 3600e3 && zustand.spiele.includes(s)) {
      zustand.spiele = zustand.spiele.filter(x => x !== s); geaendert = true;
      await push('Spiel aus der Liste genommen', `${paarungName(s)}: ${AUFGEBEN_STUNDEN} Stunden nach Beginn noch kein Endstand.`, { tags: ['warning'], click: s.url });
    }
  }
  speichern();

  if (gesperrt) {
    fehlerInFolge++;
    if (!sperreGemeldet) {
      await push('Ticker pausiert', 'mytischtennis blockt gerade automatische Abfragen. Der Ticker wartet länger und versucht es dann erneut.', { tags: ['warning'] });
      sperreGemeldet = true;
    }
    await pause(Math.min(INTERVALL_SEK * 2 ** fehlerInFolge, 900));
    continue;
  }

  // Steht in nächster Zeit nichts an? Dann auf GitHub beenden (der nächste geplante Lauf übernimmt).
  const bald = zustand.spiele.some(s => !s.start || new Date(s.start).getTime() - Date.now() <= (VORLAUF_MIN + 5) * 60e3);
  if (!bald && !dauerhaft) { log('Gerade kein Spiel fällig – Ende dieses Laufs.'); break; }
  await pause(bald ? INTERVALL_SEK : 120);
}
speichern();
