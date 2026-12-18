# Fornitori nel pacchetto ASL e nome fornitore negli ingressi

## Stato attuale verificato

- La tabella `suppliers` (colonne `id`, `user_id`, `name`, `vat`, `created_at`) ha 0 righe per tutte le aziende. Nessun punto del codice vi inserisce righe: compare solo in lettura (`fetchSuppliersList` in `src/pages/Reports.tsx`) e in cancellazione account.
- `raw_materials.supplier_id` esiste con foreign key verso `suppliers`, ma è vuoto su 1049 ingressi su 1049. Il fornitore vive solo in `raw_materials.supplier_name` (testo libero).
- La sezione «Fornitori» del pacchetto legge `suppliers`, quindi stampa sempre «Nessun fornitore registrato». Filtro azienda e paginazione sono corretti: la tabella è davvero vuota.
- Numero DDT e quantità: il codice li salva e li stampa, ma nel trimestre ott-dic sono stati compilati solo in 2 ingressi su 309. Non è un difetto di lettura o di stampa.
- La pagina `/fornitori` (`src/pages/Suppliers.tsx`) è un elenco in sola lettura ricavato dai nomi degli ingressi; non esiste un'anagrafica modificabile.

## Fase 1 — correzione minima, senza database

Nessuna migration, nessuna scrittura sui dati esistenti, nessuna modifica a OCR, data documento o foto DDT.

1. Nuovo file `src/lib/supplierNames.ts` con due funzioni pure:
   - `normalizeSupplierName(nome)`: toglie spazi iniziali e finali, riduce gli spazi multipli a uno, confronta senza distinguere maiuscole e minuscole.
   - `groupSuppliers(ingressi)`: raggruppa per nome normalizzato e restituisce, per ogni fornitore, la scrittura più usata, il numero di ingressi e la data dell'ultimo ingresso, più il conteggio degli ingressi senza fornitore.
2. `src/pages/Reports.tsx`, sezione «Fornitori» del pacchetto ASL:
   - l'elenco si ricava dagli ingressi del periodo già letti da `fetchIncoming` (completi grazie a `fetchAllPages`);
   - colonne: Fornitore, Ingressi nel periodo, Ultimo ingresso;
   - titolo «Fornitori del periodo»; se esistono ingressi senza nome, una riga finale «Ingressi senza fornitore indicato: N»;
   - «Nessun fornitore registrato» resta solo quando il periodo non ha ingressi con nome;
   - `fetchSuppliersList` e `suppliersTable` vengono sostituite; nessun'altra sezione cambia.
3. `src/pages/Incoming.tsx`, solo il valore salvato del nome fornitore: `supplierName.trim()` nei due percorsi di salvataggio (titolare e operatore). Nessun cambio a OCR, date o altri campi.
4. `src/pages/Suppliers.tsx`:
   - elenco raggruppato con `groupSuppliers`, letto per intero con `fetchAllPages` (oggi si ferma a 1000 righe);
   - il dettaglio di un fornitore oggi cerca il nome esatto senza spazi finali e quindi non trova gli ingressi salvati con lo spazio finale: verrà filtrato lato client sul nome normalizzato.
5. Test in `src/test/supplierNames.test.ts`: spazi finali, maiuscole/minuscole, spazi multipli, nome vuoto o nullo, conteggi e ultima data, scritture diverse che NON vengono unite («Disomma», «Le delizie del sud srl»), elenco vuoto.
6. Esecuzione di test, typecheck e build; nessuna pubblicazione.

## Fase 2 — anagrafica fornitori collegata (solo dopo ok esplicito del titolare)

Richiede una migration sul database condiviso e una scrittura sui dati reali, quindi resta ferma finché non viene approvata. La SQL andrebbe preparata in `drizzle/pending/` come per le chiusure.

- Indice univoco su `suppliers (user_id, nome normalizzato)` per impedire doppioni.
- Funzione di database «trova o crea fornitore» per azienda, usata dal salvataggio del titolare e da `operator_admin_insert_raw_materials` (il 90% degli ingressi reali arriva da lì, senza sessione utente: il collegamento deve avvenire dentro la funzione, con l'azienda dell'operatore).
- Riempimento una tantum di `supplier_id` sugli ingressi esistenti, ripetibile senza effetti doppi: crea un fornitore per nome normalizzato e collega solo le righe con `supplier_id` vuoto. Non modifica `supplier_name`.
- Pagina `/fornitori` con modifica di nome e P.IVA e unione manuale di due fornitori decisa dal titolare.
- Il pacchetto ASL continuerebbe a stampare i fornitori usati nel periodo, aggiungendo la P.IVA quando presente.

## Cosa non verrà fatto e perché

- Nessuna unione automatica «per somiglianza» (es. «Disomma» con «Di somma», «Le delizie» con «Le delizie del sud srl», «Dolita» con «OLEARIA Dolita»): un abbinamento sbagliato su un documento per l'ASL è peggio di due righe distinte. Si uniscono solo nomi identici dopo la normalizzazione.
- Nessun abbinamento per P.IVA: la lettura del documento non estrae la P.IVA e la logica OCR non si tocca.
- Nessuna correzione di numero DDT e quantità mancanti: i dati non sono stati inseriti e non si possono ricostruire. Renderli obbligatori è una scelta del titolare, fuori da questo piano.
- Nessuna modifica a foto DDT, OCR, data documento, regole di accesso o altri registri.

## Dettagli tecnici

- Normalizzazione: `trim()`, `replace(/\s+/g, " ")`, `toLocaleLowerCase("it")`; chiave solo per il confronto, il testo stampato è la scrittura più frequente del gruppo.
- `fetchIncoming` seleziona già `supplier_name`, `document_date`, `created_at`: la fase 1 non aggiunge letture al pacchetto.
- Regole di accesso attuali: `suppliers` e `raw_materials` hanno una sola regola «solo la propria azienda» (`auth.uid() = user_id`); la fase 1 non le tocca. In fase 2 la funzione «trova o crea» deve ricevere l'azienda dal contesto (utente o operatore verificato con PIN), mai dal client.
- Rischio noto della fase 1: due fornitori realmente diversi con lo stesso nome risultano una riga sola; con testo libero non è distinguibile.
