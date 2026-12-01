# tt-ticker

Push-Nachrichten aufs Handy (über [ntfy](https://ntfy.sh)), sobald es bei einem Spiel auf mytischtennis.de einen neuen Spielstand gibt.

- meldet jeden beendeten Satz, jedes beendete Einzel/Doppel und den Endstand
- beliebig viele Spiele, auch Spiele in der Zukunft (Abfrage beginnt 15 Minuten vor Spielbeginn)
- Spiele werden vom Handy aus über einen ntfy-Eingabekanal hinzugefügt

Läuft auf einem PC zu Hause. Abfragen aus Rechenzentren (z. B. GitHub Actions) beantwortet mytischtennis.de nicht.

## Einrichtung

1. Node.js installieren (ab Version 18).
2. Zwei Dateien neben `ticker.mjs` anlegen, jeweils mit einem zufälligen, schwer zu erratenden Kanalnamen:
   - `kanal.txt` – hierhin gehen die Spielstände
   - `eingabe.txt` – hierhin schickst du Links zu Spielen
3. In der ntfy-App beide Kanäle abonnieren.
4. `Ticker starten.cmd` (sichtbares Fenster) oder `Autostart einrichten.cmd` (unsichtbar, startet bei jeder Anmeldung).

## Bedienung über den Eingabekanal

| Nachricht | Wirkung |
|---|---|
| Link zu einem Spielbericht auf mytischtennis.de | Spiel wird beobachtet |
| `liste` | zeigt alle beobachteten Spiele |
| `stopp <Link>` | Spiel entfernen |
| `stopp alle` | alle Spiele entfernen |

Abgeschlossene Spiele verschwinden nach dem Endstand von selbst aus der Liste.

Optionen: `--nur-spiele` (keine Nachricht pro Satz).
