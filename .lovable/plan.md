# Dialogo «Che tipo di attività hai?»: analisi e correzione

## 1. Dove compare, con quale condizione, dove si salva
- Il dialogo è in `src/components/ActivityProfileDialog.tsx`. Viene montato in `src/components/AppShell.tsx` (riga 321) con `allowDismiss={false}`, che blocca X, Esc e il click fuori.
- Si apre da `AppShell.tsx` (righe 102-107), quando `user && !profile`, dopo 400 ms.
- `profile` viene da `src/hooks/useActivityProfile.tsx`, che legge **solo `localStorage`, chiave `haccp.activityProfile`**. Non c'è nessuna tabella né colonna nel database.
- La scelta viene salvata nello stesso `localStorage` (`setProfile`). Si può modificare anche da Impostazioni › Profilo attività (`src/components/settings/ActivityProfileTab.tsx`).
- **Causa del caso segnalato:** la scelta vale per il singolo browser o dispositivo. Un'azienda con dati reali la rivede su ogni nuovo dispositivo o browser, dopo aver cancellato i dati del browser o nell'app installata. Lo stesso vale per chi ha già scelto altrove.

## 2. Chi lo vede
- Lo vede chiunque abbia una sessione da titolare (`user`) su quel dispositivo, anche se sopra è attiva una sessione operatore, perché la condizione non guarda `operator`.
- Un operatore che accede da solo, senza sessione del titolare, non lo vede.
- Chiunque lo veda può salvare: non servono permessi, visto che si scrive solo nel browser. Quindi un operatore davanti al dispositivo del titolare può scegliere al posto suo.
- Chiudere la scheda o fare logout non salva nulla. Al prossimo accesso sullo stesso dispositivo il dialogo ricompare.

## 3. Cosa dipende dal tipo di attività (punti reali nel codice)
Se il tipo non è impostato (`null`):
- **Menu** (`AppShell.tsx` righe 137-150): con `visibleRoutes = null` si vedono **tutte** le voci. Non si rompe niente, c'è solo qualche voce in più.
- **Etichette delle voci** (`productionLabel`, `recurringLabel`): mostrano «Lavorazioni» e «Lavorazioni ricorrenti».
- **Archivio** (`src/pages/Archive.tsx` riga 106, `archiveProductsLabel`): la scheda si chiama «Prodotti».
- **Produzione** (`src/pages/Production.tsx` righe 41-90 e 446-449): si comporta come un laboratorio. Niente filtro sul reparto Cucina, stesso sottotitolo e stessi pulsanti di Lavorazioni.
- **Reparto Cucina** (`AppShell.tsx` righe 110-131): non viene creato in automatico.
- Registri, etichette di stampa, report e pacchetto ispezione **non usano** il tipo di attività: nessun file al di fuori di quelli sopra lo legge.

Conclusione: senza scelta l'app funziona. Mostra solo il menu completo e i nomi da laboratorio, quindi rimandare la scelta è sicuro.

## 4. Correzione minima proposta
- In `AppShell.tsx` passare `allowDismiss` (cioè `true`). X, Esc e click fuori torneranno a chiudere il dialogo.
- In `ActivityProfileDialog.tsx` aggiungere il pulsante «Decidi più tardi», che chiude il dialogo.
- Rimando: salvare in `sessionStorage` un segnale «rimandato», così il dialogo non riappare a ogni cambio di pagina nella stessa sessione. Ricomparirà al prossimo accesso o alla riapertura della scheda. Non viene salvato nessun tipo di default.
- Mostrare il dialogo solo con sessione titolare **e senza operatore attivo**: aggiungere `!operator` alla condizione.
- Promemoria non bloccante: un piccolo banner in Dashboard («Imposta il tipo di attività per personalizzare il menu») con un pulsante che porta a Impostazioni › Profilo attività. Il banner è visibile finché `profile` è `null` e solo al titolare.
- In Impostazioni la scelta è già modificabile: non cambia nulla.

Rischio da sapere: finché la scelta resta nel browser, chi usa più dispositivi rivedrà il dialogo o il banner su ognuno. Ora però non resta più bloccato. Per risolverlo davvero serve salvare la scelta nel database (vedi Idee opzionali).

## 5. File, database, rischi
- File toccati: `src/components/AppShell.tsx`, `src/components/ActivityProfileDialog.tsx`, `src/pages/Dashboard.tsx` (banner).
- Nessuna migration, nessuna modifica a regole di accesso o policy, nessun dato toccato.
- **Aziende che hanno già scelto:** su quel dispositivo non cambia nulla.
- **Aziende che non hanno ancora scelto:** possono chiudere il dialogo e vedono il menu completo con il banner.

## 6. Piano di verifica (in anteprima, con l'account demo, mai sull'app pubblicata)
1. Tipo non impostato (`localStorage` vuoto): il dialogo compare, e X, Esc, click fuori e «Decidi più tardi» lo chiudono. La navigazione funziona e il banner è visibile.
2. Rimando: cambiando pagina il dialogo non ricompare. Dopo una nuova scheda o un nuovo accesso ricompare.
3. Dopo una scelta e il ricaricamento della pagina: niente dialogo, niente banner, menu filtrato.
4. Modifica da Impostazioni: il menu e le etichette si aggiornano.
5. Sessione operatore attiva: nessun dialogo e nessun banner.
6. Tipo già salvato: comportamento identico a oggi.

## Idee opzionali (non incluse)
Salvare il tipo di attività per azienda nel database (nuova colonna in `company_settings`, con migration), per avere la stessa scelta su tutti i dispositivi. Per chi l'ha già scelta, il valore verrebbe copiato una volta dal browser.
