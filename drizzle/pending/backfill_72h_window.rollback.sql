-- Rollback di backfill_72h_window.sql (NON applicato). Nessun dato viene toccato.
DROP TRIGGER IF EXISTS temperatures_entry_window ON public.temperatures;
DROP TRIGGER IF EXISTS sanitations_entry_window ON public.sanitations;
DROP FUNCTION IF EXISTS public.enforce_record_entry_window();

-- Ripristino delle due funzioni operatore allo stato del 16/12/2026:
-- basta togliere da ciascuna il blocco
--   IF p_event_date IS NULL OR (...) THEN RETURN jsonb_build_object('ok', false, 'error', 'date'); END IF;
-- con CREATE OR REPLACE FUNCTION, lasciando invariato tutto il resto.
