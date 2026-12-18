# Pacchetto ASL: taglio a 1000 righe — audit e piano di correzione

Solo lettura eseguita: `src/pages/Reports.tsx`, `src/hooks/useClosures.tsx`, `src/hooks/useCompany.tsx` e un conteggio aggregato sul database. Nessun file dell'app, nessun dato e nessuna migration toccati.

## 1. Query del pacchetto ASL (`generateAslPackage`, `Reports.tsx` righe 1204-1427)

Nessuna delle query di contenuto ha `.limit()` o `.range()`. Tutte filtrano `user_id = utente`. Tutte scartano `error` (`const { data } = await ...; data ?? []`).

| Funzione (riga) | Tabella | Filtro data | Ordinamento | Righe reali trimestre ott-dic / anno 2026 (account più grande) | Supera 1000? |
|---|---|---|---|---|---|
| `fetchSanitations` (287) | `sanitations` | `event_date >= start`, `< end` | solo `event_date` (nessun tie-breaker) | 1267 / 3447 | **sì, già nel trimestre** |
| `fetchTemperatures` (276) | `temperatures` | `event_date` | `event_date`, `recorded_at` | 817 / 2183 | anno sì, trimestre vicino |
| `fetchProduction` (310) | `products` | `production_date` | solo `production_date` | 802 / 2255 | anno sì, trimestre vicino |
| `fetchIncoming` (320) | `raw_materials` | `created_at` con `T00:00:00` | `created_at` | 309 / 1022 | anno sì |
| `fetchBlastChillings` (340) | `blast_chillings` | `started_at` | `started_at` | 2 / 2 | oggi no |
| `fetchHolding` (350) | `holding_records` | `recorded_at` | `recorded_at` | 0 / 4 | oggi no |
| `fetchOilChecks` (360) | `oil_checks` | `checked_at` | `checked_at` | nessuna riga | oggi no |
| `fetchPreparations` (370) | `preparations` | `prepared_at` | `prepared_at` | 2 / 2 | oggi no |
| `fetchNonConformities` (615) | `non_conformities` | rilevate nel periodo oppure aperte prima di `end` | `detected_at` | 3 in totale | oggi no |
| `fetchOutOfServiceAssets` (643) | `non_conformities` + `assets` (655) | sovrapposte al periodo | `detected_at` | poche | no |
| `fetchOperatorsList` (590) | `operators` | nessuno | `name` | anagrafica | no |
| `fetchAssetsList` (599) | `assets` | nessuno | `name` | anagrafica | no |
| `fetchSuppliersList` (607) | `suppliers` | nessuno | `name` | anagrafica | improbabile |
| `maskOperators` (298) | `operators` | `id in (...)` | — | secondaria | no |
| `attachDepartments` (331) | `departments` | `id in (...)` | — | secondaria | no |
| `loadClosures` (`useClosures.tsx` 34-35) | `closure_weekly_rules`, `closure_periods` | nessuno | `valid_from` / `start_date` | poche | no |
| `useCompany` (36) | `company_settings` | — | — | 1 riga | no |

Altri punti:
- Scadenze: non presente come sezione/query nel pacchetto.
- Foto DDT: nessuna query; `fetchIncoming` non seleziona `document_image_url`, quindi il filtro alla riga 1329 non trova mai nulla (più `.slice(0, 30)`). Difetto separato, fuori da questa correzione.
- Unico `.limit()` in tutto il file: `.limit(50)` alla riga 127, sull'elenco «Pacchetti ASL archiviati» (`asl_packages`). Non riguarda il contenuto del PDF.
- I report singoli (`generate`, riga 1431) usano gli stessi `fetch…`: hanno lo stesso taglio.

## 2. Causa del taglio

Limite predefinito di 1000 righe per risposta dell'API dati, **non** un limite scritto nel codice: `fetchSanitations` (righe 288-294) fa una sola richiesta senza `.range()`.

Riscontro sui dati reali (trimestre 01/10-31/12/2026, stesso account): 1267 sanificazioni, di cui 1006 fino al 30/11 e 261 in dicembre. Con ordinamento crescente la risposta si ferma alla riga 1000: tutto dicembre manca e mancano anche **6 righe del 30/11**. La sintesi dice 1000 perché `computeSummary` (riga 1270) conta l'array già tagliato.

Non verificato da qui: il valore esatto del tetto impostato sul backend (non leggibile); le 1000 righe esatte e l'assenza di limiti nel codice sono coerenti con il valore predefinito.

## 3. Correzione minima

Nuovo file `src/lib/fetchAllPages.ts`, piccolo e senza dipendenze dal PDF:

```text
fetchAllPages(buildQuery, { pageSize = 1000 })
  buildQuery() -> query già filtrata e ordinata (ricostruita a ogni pagina)
  pagina 1: .range(0, pageSize-1) con count "exact"  -> totale atteso
  pagine successive: .range(from, from+pageSize-1), from avanza delle righe ricevute
  stop: righe raccolte >= totale, oppure pagina vuota
  errore in qualunque pagina -> throw
  a fine lettura: righe raccolte != totale -> una sola rilettura completa, poi throw
```

Applicazione in `Reports.tsx`:
- Con paginazione e tie-breaker `.order("id")` in coda all'ordinamento attuale: `fetchSanitations`, `fetchTemperatures`, `fetchProduction`, `fetchIncoming`, `fetchBlastChillings`, `fetchHolding`, `fetchOilChecks`, `fetchPreparations`, `fetchNonConformities`, `fetchOutOfServiceAssets`, `fetchSuppliersList`, `fetchAssetsList`, `fetchOperatorsList`.
- Solo controllo errore (throw), senza paginazione: `maskOperators`, `attachDepartments`, lettura `assets` alla riga 655, e `loadClosures` nel pacchetto (oggi un errore lì fa sparire le righe «Attività chiusa»).
- `id` serve solo per ordinare: non va aggiunto alle colonne selezionate, quindi tabelle e colonne del PDF restano identiche.

Perché `.limit(10000)` non basta: il tetto è applicato dal server; una richiesta di 10000 righe ne riceve comunque al massimo 1000, senza errore. Il risultato sarebbe identico a oggi.

## 4. Controlli anti-troncamento

- Totale `count: "exact"` con gli stessi filtri, confrontato con le righe scaricate, per ogni registro.
- Errore o differenza: `generateAslPackage` si ferma prima di disegnare, archiviare e scaricare. Messaggio: «Pacchetto non generato: lettura incompleta del registro <nome> (<scaricate> di <attese>). Riprova.» Nessun PDF, nessuna riga in `asl_packages`.
- Stesso comportamento per i report singoli (`generate`).
- `computeSummary` resta invariata: riceve gli array completi, quindi sintesi e righe coincidono.
- Nessun testo, colonna o layout del PDF cambia.

## 5. Rischi collaterali

- Duplicati/mancanti tra pagine: oggi `sanitations` e `products` ordinano solo per data, con decine di righe uguali per giorno; senza tie-breaker su `id` il confine tra pagine non è stabile. Coperto dal punto 3.
- Registrazione inserita durante la lettura: il totale può cambiare tra le pagine; coperto da una rilettura, poi errore.
- Prestazioni: anno intero circa 8900 righe, circa 12 richieste al posto di 4; pagine in sequenza per registro, registri in parallelo come oggi.
- Memoria e tempo PDF: generazione nel browser con `jspdf-autotable`; un anno produce alcune centinaia di pagine. Su telefono può richiedere parecchi secondi; nessun timeout server perché non c'è server. Da misurare in verifica, non stimato qui.
- Archiviazione: il PDF annuale è più grande; il caricamento resta «best-effort» (riga 1389) e in caso di errore avvisa senza bloccare il download.
- Foto DDT: nessun impatto, perché oggi non vengono mai allegate.
- Non corretti in questo intervento: filtri `T00:00:00` in UTC, «Ultimo mese», foto DDT, giorni aperti senza registrazioni.

## 6. Verifica senza toccare l'account reale

1. Test unitari `src/test/fetchAllPages.test.ts` con una finta query in memoria (nessun database):
   - 1267 righe, pagine da 1000: restituite 1267, due richieste, ultime righe comprese;
   - 1000 righe esatte e 2000 esatte: nessuna riga persa né richiesta infinita;
   - risposta più corta della pagina richiesta (tetto server più basso): prosegue fino al totale;
   - errore alla seconda pagina: eccezione, nessun risultato parziale;
   - totale diverso dalle righe: una rilettura, poi eccezione;
   - 0 righe: array vuoto senza errore.
2. Suite completa, typecheck e build con numeri reali.
3. Confronto in sola lettura: conteggio SQL per registro e periodo (oggi 1267 sanificazioni, 261 in dicembre, 1006 fino al 30/11) contro i numeri della sintesi del nuovo PDF.
4. Prova a schermo: serve un'utenza con più di 1000 righe. Creare dati di prova scriverebbe sul database condiviso, e generare il pacchetto dall'account reale aggiunge una riga e un file all'archivio pacchetti. Entrambe richiedono l'ok di Gennaro; senza ok la prova si ferma ai punti 1-3 e la rigenerazione la fa Gennaro: attesi dicembre presente, 30/11 completo, totale sanificazioni uguale al conteggio del punto 3.

## File toccati in fase di build

- nuovo `src/lib/fetchAllPages.ts`
- nuovo `src/test/fetchAllPages.test.ts`
- `src/pages/Reports.tsx` (solo le funzioni `fetch…`, `maskOperators`, `attachDepartments`, lettura chiusure e messaggio d'errore)

Nessuna migration, nessuna funzione backend, nessuna pubblicazione.
