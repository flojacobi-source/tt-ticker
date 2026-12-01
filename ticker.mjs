// Tischtennis-Ticker -> Push-Nachricht (ntfy)
// Aufruf:  node ticker.mjs <Spielbericht-Link von mytischtennis.de>
// Optional: --nur-spiele   (keine Nachricht pro Satz, nur bei Spielende eines Einzels/Doppels)
//           --test         (einmal abfragen, Stand als Nachricht schicken, beenden)

// ntfy-Kanal: aus Umgebungsvariable NTFY_TOPIC oder aus der (nicht hochgeladenen) Datei kanal.txt
import { readFileSync } from 'node:fs';
const NTFY_TOPIC = (process.env.NTFY_TOPIC || (() => { try { return readFileSync(new URL('./kanal.txt', import.meta.url), 'utf8'); } catch { return ''; } })()).trim();
if (!NTFY_TOPIC) { console.log('Kein ntfy-Kanal: NTFY_TOPIC setzen oder kanal.txt anlegen.'); process.exit(1); }
const INTERVALL_SEK = 60;               // Abfrage-Abstand – bitte nicht viel kleiner machen
const MAX_STUNDEN = 6;                  // spätestens dann aufhören

const ROUTE_ID = 'routes/click-tt+/$association+/$season+/$type+/$groupname.gruppe.$urlid+/spielbericht.$meeting_id.$meeting_name';

const args = process.argv.slice(2);
const url = args.find(a => a.startsWith('http'));
const nurSpiele = args.includes('--nur-spiele');
const testModus = args.includes('--test');
if (!url || !url.includes('/spielbericht/')) {
  console.log('Bitte den Link zum Spielbericht angeben:\n  node ticker.mjs https://www.mytischtennis.de/click-tt/.../spielbericht/...');
  process.exit(1);
}

const zeit = () => new Date().toLocaleTimeString('de-DE');
const pause = s => new Promise(r => setTimeout(r, s * 1000));

async function push(title, message, { tags = [], priority = 3 } = {}) {
  try {
    const r = await fetch('https://ntfy.sh/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ topic: NTFY_TOPIC, title, message, tags, priority }),
    });
    if (!r.ok) console.log(`[${zeit()}] ntfy-Fehler ${r.status}`);
  } catch (e) { console.log(`[${zeit()}] ntfy nicht erreichbar: ${e.message}`); }
}

class BotSperre extends Error {}

async function holeBericht() {
  const u = new URL(url);
  u.searchParams.set('_data', ROUTE_ID);
  const r = await fetch(u, { headers: { 'User-Agent': 'Mozilla/5.0 (privater Spielstand-Ticker)', 'Accept': 'application/json' } });
  const typ = r.headers.get('content-type') || '';
  if (r.status === 403 || r.status === 429 || !typ.includes('json')) throw new BotSperre(`HTTP ${r.status}, ${typ || 'kein Typ'}`);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const d = await r.json();
  if (!d?.meetingReport?.match) throw new BotSperre('unerwartete Antwort');
  return d.meetingReport;
}

const name = p => p ? p.lastname : '?';
const spieler = (m, seite) => m.game_type === 'double'
  ? `${name(m[`mm_player${seite}1`])}/${name(m[`mm_player${seite}2`])}`
  : name(m[`mm_player${seite}1`]);
function saetze(m) {
  const s = [];
  for (let i = 1; i <= 5; i++) {
    const h = m[`set${i}_home`], g = m[`set${i}_guest`];
    if (h || g) s.push(`${h}:${g}`);
  }
  return s;
}
const fertig = m => m.winner_is_home !== null && m.winner_is_home !== undefined;

let start = Date.now(), vorher = null, fehlerInFolge = 0, sperreGemeldet = false;

console.log(`Ticker läuft – Kanal "${NTFY_TOPIC}", Abfrage alle ${INTERVALL_SEK} s. Beenden mit Strg+C.`);

while (true) {
  try {
    const b = await holeBericht();
    fehlerInFolge = 0; sperreGemeldet = false;
    const titel = `${b.team_home} ${b.matches_home}:${b.matches_guest} ${b.team_guest}`;
    const jetzt = Object.fromEntries(b.match.map(m => [m.match_name, m]));

    if (vorher === null) {
      const laufend = b.match.filter(m => !fertig(m) && saetze(m).length).map(m => `${m.match_name} ${spieler(m,1)} – ${spieler(m,2)} ${m.sets_home}:${m.sets_guest}`);
      await push(titel, `Ticker gestartet.${laufend.length ? '\nLäuft: ' + laufend.join('; ') : ''}`, { tags: ['ping_pong'] });
      console.log(`[${zeit()}] ${titel}`);
      if (testModus) break;
    } else {
      for (const m of b.match) {
        const a = vorher[m.match_name];
        if (!a) continue;
        const paarung = `${m.match_name} ${spieler(m,1)} – ${spieler(m,2)}`;
        if (fertig(m) && !fertig(a)) {
          const sieger = m.winner_is_home ? spieler(m,1) : spieler(m,2);
          await push(titel, `${paarung}: ${sieger} gewinnt ${m.sets_home}:${m.sets_guest} (${saetze(m).join(', ')})`, { tags: ['white_check_mark'], priority: 4 });
          console.log(`[${zeit()}] Spiel beendet: ${paarung} ${m.sets_home}:${m.sets_guest}`);
        } else if (!nurSpiele && !fertig(m) && (m.sets_home !== a.sets_home || m.sets_guest !== a.sets_guest)) {
          const letzter = saetze(m).slice(0, m.sets_home + m.sets_guest).pop() || '';
          await push(titel, `${paarung}: Satz ${letzter} → Sätze ${m.sets_home}:${m.sets_guest}`, { tags: ['ping_pong'], priority: 2 });
          console.log(`[${zeit()}] Satz: ${paarung} ${m.sets_home}:${m.sets_guest}`);
        }
      }
    }
    vorher = jetzt;

    const alleFertig = b.match.every(fertig);
    if (b.end_date || alleFertig || b.matches_home >= 6 || b.matches_guest >= 6) {
      await push(`Endstand: ${titel}`, `Sätze ${b.sets_home}:${b.sets_guest}, Bälle ${b.games_home}:${b.games_guest}`, { tags: ['trophy'], priority: 5 });
      console.log(`[${zeit()}] Begegnung beendet – Ticker stoppt.`);
      break;
    }
  } catch (e) {
    fehlerInFolge++;
    console.log(`[${zeit()}] Abfrage fehlgeschlagen (${fehlerInFolge}x): ${e.message}`);
    if (e instanceof BotSperre && !sperreGemeldet) {
      await push('Ticker pausiert', 'mytischtennis blockt gerade automatische Abfragen. Der Ticker wartet länger und versucht es dann erneut.', { tags: ['warning'] });
      sperreGemeldet = true;
    }
    if (testModus) break;
    // Bei Fehlern deutlich länger warten (bis 15 Minuten), statt weiter zu drängeln
    await pause(Math.min(INTERVALL_SEK * 2 ** fehlerInFolge, 900));
  }
  if (Date.now() - start > MAX_STUNDEN * 3600e3) { console.log('Zeitlimit erreicht – Ticker stoppt.'); break; }
  await pause(INTERVALL_SEK);
}
