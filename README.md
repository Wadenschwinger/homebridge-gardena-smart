# GARDENA smart Mäher für Homebridge

Dieses inoffizielle Plugin zeigt einen GARDENA smart Mähroboter und seinen Akkustand in Apple Home an. Wähle **eine** Variante pro Mäher.

- **HomeKit-Schalter** für Start und Parken. Das ist der einfachste Einstieg.
- **Matter** für zusätzliche Befehle wie Pause und Fortsetzen. Apple Home zeigt den Mäher dabei als Saugroboter an.

> **Achtung** — Einschalten bzw. „Reinigen“ kann den echten Mäher sofort starten, auch per Siri oder Automation. Prüfe vor dem ersten Start die Mähfläche und beaufsichtige den Test. Ein bestätigter API-Befehl garantiert keine Bewegung oder Abschaltung. Nutze zum Notstopp die Stopptaste am Gerät.

## 1. Zugang vorbereiten

Du brauchst Homebridge 2, eine dazu passende Node.js-Version (22, 24 oder 26), einen GARDENA smart Mäher mit Gateway und Internetzugang.

1. Melde dich im [Husqvarna Developer Portal](https://developer.husqvarnagroup.cloud/) mit dem Konto an, das Zugriff auf den Mäher hat.
2. Erstelle eine Anwendung und aktiviere die **Authentication API** und die [GARDENA smart system API](https://developer.husqvarnagroup.cloud/apis/GARDENA+smart+system+API).
3. Halte den Application Key (`clientId`) und das Application Secret (`clientSecret`) bereit. Trage beide nur lokal in Homebridge ein. Schütze auch die Backups der Konfiguration.

## 2. Installieren

Sichere zuerst deine Homebridge-Konfiguration. Öffne das Terminal der Homebridge-Umgebung. Bei Docker führst du den Befehl im Homebridge-Container aus. Wenn dein Plugin-Verzeichnis unter `/homebridge/node_modules` liegt, verwende

```sh
cd /homebridge
npm install --save https://github.com/Wadenschwinger/homebridge-gardena-smart/archive/refs/tags/v0.3.3.tar.gz
```

Bei einer globalen npm-Installation von Homebridge verwende stattdessen im selben Node.js-Umfeld

```sh
npm install -g https://github.com/Wadenschwinger/homebridge-gardena-smart/archive/refs/tags/v0.3.3.tar.gz
```

Der Paketname lautet `homebridge-gardena-smart-personal`. Starte Homebridge neu.

## 3. Als HomeKit-Schalter einrichten

Öffne in der Homebridge-Oberfläche unter **Plugins** die Einstellungen des Plugins. Gib Name, Application Key und Application Secret ein. Alternativ füge folgendes Objekt in die bestehende Liste `accessories` der Homebridge-Konfiguration ein und ersetze die Platzhalter.

```json
{
  "accessory": "GardenaSmartMower",
  "name": "Mähroboter",
  "clientId": "DEIN_APPLICATION_KEY",
  "clientSecret": "DEIN_APPLICATION_SECRET",
  "mowingDurationSeconds": 1800
}
```

Speichere die Einstellungen und starte Homebridge neu. Prüfe im Log, ob „Gardena-Ereignisstream verbunden“ erscheint. Kontrolliere zuerst den Akkustand in Apple Home. **Ein** startet im Beispiel eine Fahrt für 30 Minuten. **Aus** parkt bis zum nächsten geplanten Termin.

### Optionale Einstellungen für beide Varianten

| Feld | Bedeutung |
| --- | --- |
| `mowingDurationSeconds` | Dauer in ganzen Minuten, angegeben in Sekunden. Erlaubt sind 60 bis 86400 in 60er-Schritten. Ohne Angabe gelten 10800 Sekunden (3 Stunden). |
| `locationId` | Bei mehreren Standorten die ID des gewünschten Standorts aus `GET /locations` der GARDENA API v2. |
| `deviceId` | Bei mehreren Mähern die Geräte-ID aus `relationships.device.data.id` des passenden `MOWER`-Eintrags in `GET /locations/{locationId}`. |

## Alternative zu Schritt 3 — Matter

Diese Variante erfordert eine Homebridge-Version mit Matter-Unterstützung für externe Geräte und einen kompatiblen Matter-Controller. Entferne einen vorhandenen Schalter für denselben Mäher und überprüfe zugehörige Automationen.

Für ausschließlich externe Matter-Geräte setze in der bestehenden Konfiguration unter `bridge.matter` die Werte `enabled` auf `false` und `externalsOnly` auf `true`. Wenn du bereits eine Matter-Bridge nutzt, behalte deren Einstellungen bei. Füge folgendes Objekt in die Liste `platforms` ein.

```json
{
  "platform": "SilenoVacuum",
  "name": "Mähroboter",
  "clientId": "DEIN_APPLICATION_KEY",
  "clientSecret": "DEIN_APPLICATION_SECRET",
  "mowingDurationSeconds": 1800,
  "allowStart": false
}
```

Ersetze die Platzhalter, speichere und starte Homebridge neu. Kopple das Gerät über seinen eigenen Matter-Code in Apple Home. Start und Fortsetzen sind standardmäßig gesperrt. Aktiviere sie bei Bedarf mit `"allowStart": true` und starte Homebridge erneut. Bestehende GARDENA-Zeitpläne bleiben unabhängig davon aktiv.

| Befehl | Wirkung |
| --- | --- |
| Reinigen | Start für die konfigurierte Dauer. Der Modus „Kurz“ begrenzt sie auf höchstens 30 Minuten. |
| Pause | Parken bis auf Widerruf |
| Fortsetzen | GARDENA-Zeitplan wieder aktivieren |
| Zur Station | Parken bis zum nächsten geplanten Termin |

## Falls der Mäher nicht reagiert

- **HTTP 401 oder 403** — Prüfe Key, Secret, Konto und beide API-Freigaben.
- **Auswahl nicht eindeutig** — Ergänze die passende Standort- oder Geräte-ID.
- **Offline** — Prüfe Gateway und Funkverbindung in der GARDENA-App. Bei getrenntem Ereignisstream oder fehlender Online-Meldung sind Befehle gesperrt. Der Matter-Akkustand kann veraltet sein. Nach einer Trennung wartet das Plugin zunächst fünf Minuten bis zum nächsten Verbindungsversuch.

## Entwicklung

Im geklonten Repository installieren `npm ci` und anschließend `npm test` die Abhängigkeiten und führen die Tests mit simulierten Antworten aus. Dabei erhält kein echter Mäher Befehle. Veröffentliche in Fehlerberichten keine Konfiguration, Geräte-IDs, Kopplungscodes oder vollständigen Logs.

Lizenz [MIT](LICENSE)
