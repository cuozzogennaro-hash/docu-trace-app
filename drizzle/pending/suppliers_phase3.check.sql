-- Prove della modifica suppliers_phase3.sql. Da eseguire SOLO su un database di prova usa e getta
-- (mai su quello dell'app): crea aziende e fornitori finti. Ogni blocco si ferma al primo controllo fallito.
\set ON_ERROR_STOP 1
INSERT INTO auth.users VALUES ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222');
INSERT INTO public.profiles VALUES ('11111111-1111-1111-1111-111111111111'), ('22222222-2222-2222-2222-222222222222');

CREATE SCHEMA t;
CREATE OR REPLACE FUNCTION t.fails(p_sql text, p_state text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  BEGIN
    EXECUTE p_sql;
  EXCEPTION WHEN OTHERS THEN
    IF SQLSTATE = p_state THEN RETURN; END IF;
    RAISE EXCEPTION 'atteso errore %, ottenuto % (%): %', p_state, SQLSTATE, SQLERRM, p_sql;
  END;
  RAISE EXCEPTION 'atteso errore %, ma il comando è riuscito: %', p_state, p_sql;
END $$;
CREATE OR REPLACE FUNCTION t.sid(p_user text, p_name text) RETURNS uuid LANGUAGE sql SECURITY DEFINER AS
  $$ SELECT id FROM public.suppliers WHERE user_id = p_user::uuid AND name = p_name $$;
CREATE OR REPLACE FUNCTION t.principal(p_user text, p_name text) RETURNS uuid LANGUAGE sql SECURITY DEFINER AS
  $$ SELECT merged_into_supplier_id FROM public.suppliers WHERE user_id = p_user::uuid AND name = p_name $$;
GRANT USAGE ON SCHEMA t TO authenticated, anon;

-- azienda 2
SET ROLE authenticated; SET test.uid = '22222222-2222-2222-2222-222222222222';
INSERT INTO public.raw_materials (user_id, supplier_name) VALUES ('22222222-2222-2222-2222-222222222222', 'Di Somma');

-- azienda 1
SET test.uid = '11111111-1111-1111-1111-111111111111';
INSERT INTO public.raw_materials (user_id, supplier_name)
SELECT '11111111-1111-1111-1111-111111111111', n FROM unnest(ARRAY['Di Somma','Di Somma','Di Somma','Disomma','Disomma','Rossi']) n;

DO $$
DECLARE u uuid := '11111111-1111-1111-1111-111111111111'; src uuid := t.sid(u::text,'Disomma'); tgt uuid := t.sid(u::text,'Di Somma'); r jsonb; v uuid; n int;
BEGIN
  -- 1) unione: sposta tutti gli ingressi, totale invariato, origine non cancellata
  PERFORM t.fails(format('SELECT public.supplier_merge(%L, %L)', src, src), '22023');
  r := public.supplier_merge(src, tgt);
  ASSERT (r->>'moved')::int = 2, 'spostati 2';
  ASSERT (SELECT count(*) FROM public.raw_materials WHERE supplier_id = tgt) = 5, '5 sotto il principale';
  ASSERT (SELECT count(*) FROM public.raw_materials WHERE supplier_id = src) = 0, 'nessuno sull''origine';
  ASSERT (SELECT count(*) FROM public.raw_materials WHERE user_id = u) = 6, 'totale azienda invariato';
  ASSERT (SELECT count(*) FROM public.raw_materials WHERE user_id = u AND supplier_id IS NULL) = 0, 'nessun ingresso senza fornitore';
  ASSERT (SELECT count(*) FROM public.raw_materials WHERE supplier_id = tgt AND supplier_name = 'Di Somma') = 5, 'nome del principale sugli ingressi';
  ASSERT (SELECT status = 'merged' AND merged_into_supplier_id = tgt AND merged_by = u AND merged_at IS NOT NULL FROM public.suppliers WHERE id = src), 'origine unita, non cancellata';
  ASSERT (SELECT count(*) FROM public.supplier_aliases WHERE supplier_id = tgt AND alias_name = 'Disomma' AND source = 'merge') = 1, 'alias';
  ASSERT (SELECT entries_count = 2 AND old_name = 'Disomma' AND new_name = 'Di Somma' AND actor_id = u FROM public.supplier_audit_log WHERE action = 'merge' AND source_supplier_id = src), 'registro unione';
  -- 2) ripetuta: nessun effetto
  r := public.supplier_merge(src, tgt);
  ASSERT (r->>'already_merged')::boolean, 'unione ripetuta senza effetti';
  ASSERT (SELECT count(*) FROM public.supplier_audit_log WHERE action = 'merge') = 1, 'una sola riga di registro';
  -- 3) origine o destinazione già unite: errore chiaro
  PERFORM t.fails(format('SELECT public.supplier_merge(%L, %L)', src, t.sid(u::text,'Rossi')), '23514');
  PERFORM t.fails(format('SELECT public.supplier_merge(%L, %L)', t.sid(u::text,'Rossi'), src), '23514');
  -- 4) alias: un nuovo ingresso con il vecchio nome va sotto il principale, senza doppione
  n := (SELECT count(*) FROM public.suppliers WHERE user_id = u);
  INSERT INTO public.raw_materials (user_id, supplier_name) VALUES (u, '  DISOMMA ') RETURNING supplier_id INTO v;
  ASSERT v = tgt, 'alias aggancia il principale';
  ASSERT (SELECT count(*) FROM public.suppliers WHERE user_id = u) = n, 'nessun doppione creato';
  ASSERT (SELECT count(*) FROM public.raw_materials WHERE supplier_id = tgt AND supplier_name = 'Di Somma') = 6, 'nome canonico sul nuovo ingresso';
  -- 5) niente cancellazioni, niente cambi di stato a mano, niente doppione mascherato
  PERFORM t.fails(format('DELETE FROM public.suppliers WHERE id = %L', src), '42501');
  PERFORM t.fails(format('UPDATE public.suppliers SET status = ''active'', merged_into_supplier_id = NULL WHERE id = %L', src), '23514');
  PERFORM t.fails(format('INSERT INTO public.suppliers (user_id, name) VALUES (%L, ''disomma'')', u), '23505');
  PERFORM t.fails(format('INSERT INTO public.supplier_aliases (user_id, supplier_id, alias_name) VALUES (%L, %L, ''x'')', u, tgt), '42501');
  PERFORM t.fails(format('INSERT INTO public.supplier_audit_log (user_id, action) VALUES (%L, ''merge'')', u), '42501');
END $$;

-- 6) percorso operatore (nessuna sessione): stesso aggancio tramite alias
SET ROLE anon; SET test.uid = '';
DO $$
DECLARE v uuid;
BEGIN
  v := public.op_insert('11111111-1111-1111-1111-111111111111', 'disomma');
  ASSERT v IS NOT NULL AND v = t.principal('11111111-1111-1111-1111-111111111111', 'Disomma'), 'operatore: alias aggancia il principale';
  PERFORM t.fails('SELECT public.supplier_archive(gen_random_uuid())', '42501');
  PERFORM t.fails('SELECT public.supplier_merge(gen_random_uuid(), gen_random_uuid())', '42501');
END $$;

SET ROLE authenticated; SET test.uid = '11111111-1111-1111-1111-111111111111';
DO $$
DECLARE u uuid := '11111111-1111-1111-1111-111111111111'; other uuid; rossi uuid := t.sid(u::text,'Rossi'); tgt uuid := t.sid(u::text,'Di Somma'); x uuid; v uuid; a uuid; b uuid; c uuid; r jsonb;
BEGIN
  -- 7) unione tra aziende diverse impossibile (il fornitore dell'altra azienda non si vede nemmeno)
  other := t.sid('22222222-2222-2222-2222-222222222222','Di Somma');
  ASSERT other IS NOT NULL, 'fornitore azienda 2';
  PERFORM t.fails(format('SELECT public.supplier_merge(%L, %L)', other, tgt), 'P0002');
  PERFORM t.fails(format('SELECT public.supplier_merge(%L, %L)', tgt, other), 'P0002');
  PERFORM t.fails(format('SELECT public.supplier_archive(%L)', other), 'P0002');
  -- 8) rinomina: ingressi aggiornati, vecchio nome alias, registro
  UPDATE public.suppliers SET name = 'Rossi Carni Srl' WHERE id = rossi;
  ASSERT (SELECT count(*) FROM public.raw_materials WHERE supplier_id = rossi AND supplier_name = 'Rossi Carni Srl') = 1, 'rinomina propagata';
  ASSERT (SELECT count(*) FROM public.supplier_aliases WHERE supplier_id = rossi AND alias_name = 'Rossi' AND source = 'rename') = 1, 'vecchio nome alias';
  ASSERT (SELECT entries_count = 1 AND old_name = 'Rossi' AND new_name = 'Rossi Carni Srl' FROM public.supplier_audit_log WHERE action = 'rename' AND source_supplier_id = rossi), 'registro rinomina';
  INSERT INTO public.raw_materials (user_id, supplier_name) VALUES (u, 'rossi') RETURNING supplier_id INTO v;
  ASSERT v = rossi, 'vecchio nome aggancia lo stesso fornitore';
  ASSERT (SELECT count(*) FROM public.raw_materials WHERE supplier_id = rossi AND supplier_name = 'Rossi Carni Srl') = 2, 'nome canonico';
  -- 9) rinomina verso un nome esistente o verso un alias altrui: bloccata
  PERFORM t.fails(format('UPDATE public.suppliers SET name = ''di  somma'' WHERE id = %L', rossi), '23505');
  PERFORM t.fails(format('UPDATE public.suppliers SET name = ''Disomma'' WHERE id = %L', rossi), '23505');
  -- rinomina all'indietro: consentita, senza alias uguale al nome
  UPDATE public.suppliers SET name = 'Rossi' WHERE id = rossi;
  ASSERT (SELECT array_agg(alias_name ORDER BY alias_name) FROM public.supplier_aliases WHERE supplier_id = rossi) = ARRAY['Rossi Carni Srl'], 'alias dopo rinomina all''indietro';
  -- 10) archivia: bloccata con ingressi, consentita e ripristinabile senza
  PERFORM t.fails(format('SELECT public.supplier_archive(%L)', tgt), '23514');
  INSERT INTO public.suppliers (user_id, name) VALUES (u, 'Inutile') RETURNING id INTO x;
  PERFORM public.supplier_archive(x);
  ASSERT (SELECT status = 'archived' AND archived_at IS NOT NULL FROM public.suppliers WHERE id = x), 'archiviato, non cancellato';
  PERFORM t.fails(format('UPDATE public.suppliers SET name = ''Altro'' WHERE id = %L', x), '23514');
  PERFORM t.fails(format('SELECT public.supplier_merge(%L, %L)', x, tgt), '23514');
  PERFORM public.supplier_restore(x);
  ASSERT (SELECT status = 'active' AND archived_at IS NULL FROM public.suppliers WHERE id = x), 'ripristinato';
  PERFORM public.supplier_archive(x);
  -- 11) nuovo ingresso con il nome di un archiviato: riattivato e collegato, nessun doppione
  INSERT INTO public.raw_materials (user_id, supplier_name) VALUES (u, 'inutile') RETURNING supplier_id INTO v;
  ASSERT v = x AND (SELECT status = 'active' FROM public.suppliers WHERE id = x), 'archiviato riattivato dal nuovo ingresso';
  ASSERT (SELECT count(*) FROM public.supplier_audit_log WHERE source_supplier_id = x AND action = 'restore' AND (details->>'automatic')::boolean) = 1, 'registro ripristino automatico';
  ASSERT (SELECT count(*) FROM public.supplier_audit_log WHERE source_supplier_id = x AND action = 'archive') = 2, 'registro archiviazioni';
  -- 12) dati scheda in conflitto: scelta obbligatoria, campo per campo
  INSERT INTO public.suppliers (user_id, name, vat, city) VALUES (u, 'Alfa', '11111111111', 'Napoli') RETURNING id INTO a;
  INSERT INTO public.suppliers (user_id, name, vat, phone) VALUES (u, 'Beta', '22222222222', '081') RETURNING id INTO b;
  PERFORM t.fails(format('SELECT public.supplier_merge(%L, %L)', a, b), '22023');
  ASSERT (SELECT status = 'active' FROM public.suppliers WHERE id = a), 'unione non riuscita: nessun effetto';
  r := public.supplier_merge(a, b, '{"vat":"source"}');
  ASSERT (SELECT vat = '11111111111' AND city = 'Napoli' AND phone = '081' FROM public.suppliers WHERE id = b), 'campi secondo la scelta';
  ASSERT (SELECT details->'field_choices'->'vat'->>'choice' = 'source' AND details->'fields_taken_from_source' ? 'city' FROM public.supplier_audit_log WHERE source_supplier_id = a AND action = 'merge'), 'scelte nel registro';
  -- 13) unioni in catena: tutto punta al principale finale
  INSERT INTO public.suppliers (user_id, name) VALUES (u, 'Gamma') RETURNING id INTO c;
  PERFORM public.supplier_merge(b, c);
  ASSERT (SELECT merged_into_supplier_id = c FROM public.suppliers WHERE id = a), 'catena appiattita';
  ASSERT (SELECT count(*) FROM public.supplier_aliases WHERE supplier_id = c AND alias_name IN ('Alfa','Beta')) = 2, 'alias ereditati';
  INSERT INTO public.raw_materials (user_id, supplier_name) VALUES (u, 'ALFA') RETURNING supplier_id INTO v;
  ASSERT v = c, 'alias di alias aggancia il principale finale';
  -- possibili doppioni ignorati: solo coppie della propria azienda
  INSERT INTO public.supplier_ignored_duplicates (user_id, supplier_a_id, supplier_b_id) VALUES (u, least(rossi, tgt), greatest(rossi, tgt));
  PERFORM t.fails(format('INSERT INTO public.supplier_ignored_duplicates (user_id, supplier_a_id, supplier_b_id) VALUES (%L, %L, %L)', u, least(other, tgt), greatest(other, tgt)), '42501');
END $$;

-- 14) isolamento tra aziende
SET test.uid = '22222222-2222-2222-2222-222222222222';
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM public.supplier_aliases) = 0, 'alias di altri non visibili';
  ASSERT (SELECT count(*) FROM public.supplier_audit_log) = 0, 'registro di altri non visibile';
  ASSERT (SELECT count(*) FROM public.suppliers) = 1 AND (SELECT count(*) FROM public.raw_materials) = 1, 'azienda 2 intatta';
END $$;

-- 15) l'eliminazione dell'intero account resta possibile
RESET ROLE;
DELETE FROM auth.users WHERE id = '11111111-1111-1111-1111-111111111111';
DO $$ BEGIN
  ASSERT (SELECT count(*) FROM public.suppliers) = 1 AND (SELECT count(*) FROM public.supplier_aliases) = 0 AND (SELECT count(*) FROM public.supplier_audit_log) = 0, 'account eliminato con tutti i suoi dati';
END $$;
\echo TUTTE LE PROVE SUPERATE
