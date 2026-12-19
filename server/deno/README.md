
# Elato AI WebSocket Server (Deno)

For more details, visit the [Elato Deno Server Docs](https://www.elatoai.com/docs/blog/edge-server).

## Gemini Live

Concierge und direkte Gemini-Personalities verwenden standardmäßig `gemini-4-live`
(explizit über `apiVersion: 'v1beta'`). `GEMINI_LIVE_MODEL` kann das Modell serverseitig
überschreiben (z. B. auch auf `gemini-live-1`); beim Deployment einen bereits gesetzten
alten Wert (wie `gemini-3.8-live`) ebenfalls ändern oder entfernen. Beim Personality-Wechsel
bleibt das ausgewählte Modell erhalten.

Die Tool-Deklarationen setzen ausdrücklich `behavior: BLOCKING`, damit Gesichtserkennung,
Memories und Personality-Wechsel abgeschlossen sind, bevor das Modell weiterantwortet.
Dafür bleibt `gemini-4-live` im schnellen Standardmodus (ohne `thinkingConfig` bzw.
`MINIMAL`), da tiefere Thinking-Stufen (`LOW`/`MEDIUM`/`HIGH`) ausschließlich
`NON_BLOCKING`-Tools unterstützen. Sprachausgabe und beide Transkriptionen bleiben
aktiviert. Alle 30 klassischen Prebuilt-Stimmen (`Aoede`, `Zephyr`, `Orus`, `Sadachbia`
usw.) funktionieren unverändert weiter; zusätzlich bietet `gemini-4-live` die erweiterte
Stimmenbibliothek mit über 2.000 Preset-Stimmen (inkl. deutscher Stimmen über
`GET /v1beta/voices?type=prebuilt`).

Referenzen: [Gemini 4 Live und Migration](https://ai.google.dev/gemini-api/docs/models/gemini-4-live),
[Live-Audio und Sprache](https://ai.google.dev/gemini-api/docs/live-api/capabilities#change-voice-and-language).

Die Integrationstests prüfen die tatsächlich vom Google-SDK serialisierten Setup- und
Begrüßungsnachrichten mit einem simulierten Transport. Nur ImageScripts WASM-Dateien
werden beim Modulimport von `deno.land` geladen; Gemini wird nicht aufgerufen:

```sh
cd server/deno
deno test --allow-env --allow-read=node_modules --allow-net=deno.land models/gemini_live_test.ts
deno check main.ts
```

## Gesichtserkennung im xiaozhi-Pfad

Optional erkennt der Server einzelne Personen über Amazon Rekognition. Unterstützt sind
der Gemini-Concierge, alle darüber gestarteten Personalities sowie direkte Gemini- und
OpenAI-Sessions. Der Account bleibt unverändert; die sprechende Person erhält ein eigenes
Profil in `known_people` unter dessen `account_id`.

Beispiel: Reachy fragt ein unbekanntes Gesicht nach dem Namen. „Leo, Amelies Bruder“
wird nach einer ausdrücklichen Zustimmung zum Merken des Gesichts gespeichert. Beim
nächsten Erkennen erhalten Reachy und die Personalities Leos Namen, die Beziehung und
seine eigenen Erinnerungen. Die angegebenen Beziehungen der bekannten Personen sind
innerhalb des Accounts verfügbar, persönliche Erinnerungen bleiben personenbezogen.
Auch Amelie muss einmal registriert werden; der DB-Name allein identifiziert kein Gesicht.

Der Web-Simulator zeigt unter der Kamera die aktuell erkannte Person mit Namen und Beziehung
sowie den sichtbaren Gesichtsausdruck aus dem Erkennungsfoto (z. B. „😊 Wirkt fröhlich“).
Die Anzeige folgt den Serverereignissen auch beim Einlernen, bei unsicheren Treffern und bei
Fehlern. Beim erneuten Erkennen oder Trennen der Verbindung wird die vorherige Person ausgeblendet.
Ist die Funktion ausgeschaltet, erscheint „Deaktiviert“. Dazu sendet der xiaozhi-Adapter eine
`custom`-Nachricht mit `action: "face_status"` und den Feldern `status`, `person` und
`expression`; sie enthält keine Gesichtsvorlagen, Fotos oder Memories. Die Firmware wertet
`face_status` derzeit nicht aus.

### Aktivierung

1. Migration `supabase/migrations/20260920120000_add_known_people.sql` anwenden.
2. Serverseitig `SUPABASE_SERVICE_ROLE_KEY`, `AWS_REGION`, `AWS_ACCESS_KEY_ID` und
   `AWS_SECRET_ACCESS_KEY` setzen; bei temporären AWS-Zugangsdaten auch `AWS_SESSION_TOKEN`.
3. `FACE_RECOGNITION_ENABLED=true` setzen und den Deno-Server neu deployen/starten.
   Standard ist `false`; ohne Aktivierung läuft der bisherige Gesprächsablauf weiter.
4. Für persönliche Langzeiterinnerungen muss die vorhandene Vertex Memory Bank mit
   `VERTEX_MEMORY_ENGINE` und `GCP_SA_KEY_JSON` oder `GCP_SA_KEY_FILE` konfiguriert sein.
   Namen und Beziehungen werden unabhängig davon in Supabase gespeichert. Bei fehlender
   Memory-Konfiguration meldet `remember` keinen erfolgreichen Save.

Die Kamera muss das MCP-Tool `self.camera.take_photo` unterstützen. Die vorhandene Firmware
sendet die übergebene `question` im Upload zurück; darin steht nun die eindeutige Fotoauftrags-ID.
Es ist keine Firmwareänderung erforderlich.

### Fehlersuche bei fehlender Erkennung

- `Face recognition: disabled` im Deno-Log nennt den Grund. In Deno Deploy muss
  `FACE_RECOGNITION_ENABLED` exakt `true` im Runtime-Kontext **Production** sein;
  ein lokaler `.env`-Wert oder ein nur für Build/Development gesetzter Wert reicht nicht.
- `Face recognition: enabled` bestätigt, dass die Personenerkennung in der Sitzung aktiv ist.
  Eine anschließende Meldung `Face recognition configuration missing` nennt fehlende
  Variablen, ohne Schlüsselwerte auszugeben. Der Simulator protokolliert die Statusereignisse
  unter `FACE` im Kamera-/Vision-Log und zeigt den Status unter „Erkannte Person“.
- `take_photo` und der Kamera-Test beschreiben Bilder; sie registrieren keine Personen.
  Für die Registrierung müssen zuerst `recognize_person` und nach ausdrücklicher Zustimmung
  `enroll_person` aufgerufen werden. Ein genannter Name allein wird nicht als Zustimmung gewertet.
- Die Migration muss in der verwendeten Supabase-Datenbank angewendet sein, damit
  `public.known_people` vorhanden ist. Profile werden dort mit Namen und Beziehung gespeichert;
  persönliche Langzeiterinnerungen liegen in der separat konfigurierten Vertex Memory Bank.
- `Face tool recognize_person failed` nennt jetzt `stage`, `source`, `code` und einen
  bereinigten Hinweis. `stage: camera` bedeutet Aufnahme-/Uploadfehler; bei
  `source: aws` bzw. `source: supabase` ist der Fehler nach der Fotoübergabe aufgetreten.
  Schlüssel, Fotos und rohe Fehlermeldungen der Anbieter werden nicht protokolliert.
  `42501` bedeutet fehlende Datenbankrechte: für `SUPABASE_SERVICE_ROLE_KEY` den
  Service-Role-/Secret-Key des richtigen Projekts verwenden, keinen Anon-/Publishable-Key.
  `PGRST205` oder `42P01` weist auf die fehlende Tabelle/Migration hin.
- Bei `AccessDeniedException` müssen IAM-Policy und `AWS_REGION` übereinstimmen.
  Die Beispiel-Policy unten erlaubt Collections nur in `eu-central-1`; mit `eu-west-1`
  kann deshalb `DetectFaces` funktionieren, während `SearchFacesByImage` abgewiesen wird.
  Der Server liest `AWS_REGION` aus seiner Umgebung, nicht aus der lokalen AWS-CLI-Konfiguration.
  Eine fehlende Collection (`ResourceNotFoundException`) ist vor der ersten Registrierung
  normal: der Server prüft dann `known_people` und legt die Collection erst beim Einlernen an.

Benötigte AWS-IAM-Rechte (AWS-Account-ID und Region ersetzen):

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": ["rekognition:DetectFaces", "rekognition:CreateCollection"],
      "Resource": "*"
    },
    {
      "Effect": "Allow",
      "Action": ["rekognition:SearchFacesByImage", "rekognition:IndexFaces", "rekognition:DeleteFaces"],
      "Resource": "arn:aws:rekognition:eu-central-1:AWS_ACCOUNT_ID:collection/elato_*"
    }
  ]
}
```

### Verhalten und Daten

- Die Begrüßungsanweisung fordert `recognize_person` vor einer persönlichen Ansprache an.
  Bei angekündigtem Sprecherwechsel oder korrigierter Identifikation kann das Modell erneut
  erkennen. Es gibt keine laufende Videoüberwachung oder automatische Sprecherverfolgung.
- Pro Aufnahme ist genau ein ausreichend helles, scharfes Gesicht erlaubt. Treffer brauchen
  mindestens 99 % Ähnlichkeit und drei Prozentpunkte Abstand zum zweitbesten Treffer.
  Diese Schwelle ist ein Startwert, keine garantierte Erkennungsgenauigkeit; auf dem echten
  Gerät insbesondere mit Geschwistern prüfen. Mehrdeutige Treffer und Fehler führen zu
  neutraler Ansprache, nicht zu einer neuen Registrierung.
- Die AWS-Collection heißt `elato_<account_uuid>`. Rekognition speichert Gesichtsvorlagen;
  Namen und Beziehungen stehen nur in Supabase. Es wird kein S3-Bucket benötigt.
- Unbekannte Aufnahmen bleiben höchstens zwei Minuten als Registrierungskandidat im
  Sitzungsspeicher. Die Registrierung verwendet genau dieses Foto und benötigt dessen
  `observation_id` sowie `consent=true`. Gesichtsfotos landen nicht im wiederverwendbaren
  Kamera-Cache und werden nicht an das Gesprächsmodell geschickt.
- `DetectFaces` fordert neben `DEFAULT` nur `EMOTIONS` an (keine Alters- oder
  Geschlechtsschätzung). Ist ein Gesichtsausdruck mit mindestens 80 % Konfidenz erkennbar
  (nicht `CALM`), erhält das Gesprächsmodell im `recognize_person`-Ergebnis
  `visible_expression` (z. B. `happy`, `sad`) als vorsichtigen Hinweis. Das ist der sichtbare
  Ausdruck in diesem Foto, keine verlässliche Stimmung; er wird nicht protokolliert und nur
  zusammen mit dem zugehörigen Erkennungsergebnis in `face_status` angezeigt. Rekognition-Kosten
  und IAM-Rechte ändern sich dadurch nicht.
- Persönliche Memory-Bank-Einträge verwenden den Scope
  `<account_uuid>:person:<person_uuid>`. Alte Account-Erinnerungen und gemischte Chatverläufe
  werden bei aktiver Gesichtserkennung nicht geladen oder automatisch einer Person zugeordnet.
  Gemini speichert zuordenbare Transkripte in diesem Scope; OpenAI nutzt explizite
  `remember`-/`recall`-Aufrufe. Gesprächszeilen behalten `user_id` und erhalten zusätzlich
  `person_id`; unklare Übergangsturns bleiben ohne Personenzuordnung. OpenAI-Protokolle bleiben
  wegen überlappender Transkriptions-/Tool-Ereignisse generell ohne `person_id`; dessen explizite
  Erinnerungen sind trotzdem personenbezogen.
- `forget_person` entfernt nach Bestätigung die erkannte Gesichtsvorlage und das Profil.
  Gesprächsprotokolle und Vertex-Erinnerungen werden dadurch nicht gelöscht. Vor dem
  administrativen Löschen eines Accounts dessen AWS-Collection separat entfernen; ein
  Supabase-Cascade löscht keine externen AWS-Daten. Bei einem protokollierten fehlgeschlagenen
  Enrollment-Rollback verwaiste Templates in der betroffenen Collection bereinigen.
- Gesichtserkennung ist Gesprächspersonalisierung, keine Anmeldung oder Zugriffskontrolle.
  Der bestehende xiaozhi-Gerätezugang über Device-ID und der Kamera-Upload bleiben bestehen;
  nur für vertrauenswürdig angebundene Geräte einsetzen und den Vision-Token konfigurieren.
  Ein Foto kann eine Person imitieren; eine Lebenderkennung ist nicht enthalten.

AWS-Referenzen: [IndexFaces](https://docs.aws.amazon.com/rekognition/latest/APIReference/API_IndexFaces.html),
[SearchFacesByImage](https://docs.aws.amazon.com/rekognition/latest/APIReference/API_SearchFacesByImage.html),
[IAM-Aktionen](https://docs.aws.amazon.com/service-authorization/latest/reference/list_amazonrekognition.html).

### Lokale Prüfung

```sh
cd server/deno
deno test --allow-env --allow-read=node_modules --allow-net=deno.land faces_test.ts face_backend_test.ts face_errors_test.ts speaker_prompts_test.ts models/gemini_live_test.ts
deno check main.ts
```

Die Tests verwenden simulierte AWS-, Kamera- und Datenbankantworten, keine echten Gesichter
oder kostenpflichtigen API-Aufrufe. Für den Gerätetest nacheinander Amelie und ihren Bruder
registrieren, neu verbinden und jeweils in eine Personality wechseln; außerdem eine Aufnahme
mit beiden Personen und einen AWS-Ausfall prüfen. Deployment und Cloud-Migration sind von
der lokalen Implementierung getrennte Schritte.
