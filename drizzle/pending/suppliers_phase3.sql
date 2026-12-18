-- NON APPLICATA: in attesa dell'ok del titolare. Da applicare al database PRIMA di pubblicare il frontend.
-- Fornitori, Fase 3: unione guidata, alias, archiviazione senza cancellazione, registro delle operazioni.
-- Rieseguibile senza effetti doppi. Non cancella dati e non modifica nessun fornitore o ingresso esistente.

-- 1) Stato del fornitore: attivo, archiviato (voce inutile, ripristinabile) o unito a un altro (alias).
ALTER TABLE public.suppliers
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS merged_into_supplier_id uuid REFERENCES public.suppliers(id),
  ADD COLUMN IF NOT EXISTS merged_at timestamptz,
  ADD COLUMN IF NOT EXISTS merged_by uuid,
  ADD COLUMN IF NOT EXISTS archived_at timestamptz,
  ADD COLUMN IF NOT EXISTS archived_by uuid;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'suppliers_status_check' AND conrelid = 'public.suppliers'::regclass) THEN
    ALTER TABLE public.suppliers
      ADD CONSTRAINT suppliers_status_check CHECK (status IN ('active', 'archived', 'merged'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'suppliers_merge_state_check' AND conrelid = 'public.suppliers'::regclass) THEN
    ALTER TABLE public.suppliers
      ADD CONSTRAINT suppliers_merge_state_check CHECK (
        (status = 'merged') = (merged_into_supplier_id IS NOT NULL)
        AND merged_into_supplier_id IS DISTINCT FROM id
      );
  END IF;
END;
$$;

CREATE INDEX IF NOT EXISTS suppliers_merged_into_idx
  ON public.suppliers (merged_into_supplier_id)
  WHERE merged_into_supplier_id IS NOT NULL;

-- 2) Nessuna cancellazione di fornitori dall'app: il permesso di eliminare viene tolto agli utenti.
--    (L'eliminazione dell'intero account resta possibile: usa un altro percorso.)
REVOKE DELETE, TRUNCATE ON public.suppliers FROM anon, authenticated;

-- 3) Alias: altri nomi dello stesso fornitore (nome di un fornitore unito, vecchio nome dopo una rinomina).
CREATE TABLE IF NOT EXISTS public.supplier_aliases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  supplier_id uuid NOT NULL REFERENCES public.suppliers(id) ON DELETE CASCADE,
  alias_name text NOT NULL,
  source text NOT NULL DEFAULT 'rename' CHECK (source IN ('merge', 'rename')),
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Un alias per azienda per nome (a meno di spazi e maiuscole): stessa regola dei nomi dei fornitori.
CREATE UNIQUE INDEX IF NOT EXISTS supplier_aliases_user_key_idx
  ON public.supplier_aliases (user_id, public.supplier_name_key(alias_name));
CREATE INDEX IF NOT EXISTS supplier_aliases_supplier_id_idx
  ON public.supplier_aliases (supplier_id);

REVOKE ALL ON public.supplier_aliases FROM anon, authenticated;
GRANT SELECT ON public.supplier_aliases TO authenticated;
GRANT ALL ON public.supplier_aliases TO service_role;
ALTER TABLE public.supplier_aliases ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "own supplier_aliases read" ON public.supplier_aliases;
CREATE POLICY "own supplier_aliases read" ON public.supplier_aliases
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));

-- 4) Registro delle operazioni sui fornitori (unione, rinomina, archiviazione, ripristino): sola lettura per l'azienda.
CREATE TABLE IF NOT EXISTS public.supplier_audit_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  actor_id uuid,
  action text NOT NULL CHECK (action IN ('merge', 'rename', 'archive', 'restore')),
  source_supplier_id uuid,
  target_supplier_id uuid,
  old_name text,
  new_name text,
  entries_count integer NOT NULL DEFAULT 0,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS supplier_audit_log_user_created_idx
  ON public.supplier_audit_log (user_id, created_at DESC);

REVOKE ALL ON public.supplier_audit_log FROM anon, authenticated;
GRANT SELECT ON public.supplier_audit_log TO authenticated;
GRANT ALL ON public.supplier_audit_log TO service_role;
ALTER TABLE public.supplier_audit_log ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "own supplier_audit_log read" ON public.supplier_audit_log;
CREATE POLICY "own supplier_audit_log read" ON public.supplier_audit_log
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));

-- 5) Possibili doppioni che il titolare ha scelto di ignorare (coppia di fornitori, in ordine di identificativo).
CREATE TABLE IF NOT EXISTS public.supplier_ignored_duplicates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  supplier_a_id uuid NOT NULL REFERENCES public.suppliers(id) ON DELETE CASCADE,
  supplier_b_id uuid NOT NULL REFERENCES public.suppliers(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (supplier_a_id < supplier_b_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS supplier_ignored_duplicates_pair_idx
  ON public.supplier_ignored_duplicates (user_id, supplier_a_id, supplier_b_id);
CREATE INDEX IF NOT EXISTS supplier_ignored_duplicates_a_idx
  ON public.supplier_ignored_duplicates (supplier_a_id);
CREATE INDEX IF NOT EXISTS supplier_ignored_duplicates_b_idx
  ON public.supplier_ignored_duplicates (supplier_b_id);

REVOKE ALL ON public.supplier_ignored_duplicates FROM anon, authenticated;
GRANT SELECT, INSERT ON public.supplier_ignored_duplicates TO authenticated;
GRANT ALL ON public.supplier_ignored_duplicates TO service_role;
ALTER TABLE public.supplier_ignored_duplicates ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "own supplier_ignored_duplicates read" ON public.supplier_ignored_duplicates;
CREATE POLICY "own supplier_ignored_duplicates read" ON public.supplier_ignored_duplicates
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS "own supplier_ignored_duplicates insert" ON public.supplier_ignored_duplicates;
CREATE POLICY "own supplier_ignored_duplicates insert" ON public.supplier_ignored_duplicates
  FOR INSERT TO authenticated
  WITH CHECK (
    user_id = (SELECT auth.uid())
    AND EXISTS (SELECT 1 FROM public.suppliers s WHERE s.id = supplier_a_id AND s.user_id = (SELECT auth.uid()))
    AND EXISTS (SELECT 1 FROM public.suppliers s WHERE s.id = supplier_b_id AND s.user_id = (SELECT auth.uid()))
  );

-- 6) Guardia sulla scheda fornitore: lo stato cambia solo con Unisci / Archivia / Ripristina,
--    un fornitore non attivo non si rinomina, e un nome non può coincidere con l'alias di un altro fornitore.
CREATE OR REPLACE FUNCTION public.suppliers_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_internal boolean := COALESCE(current_setting('app.supplier_op', true), '') = '1';
  v_other text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT v_internal THEN
      NEW.status := 'active';
      NEW.merged_into_supplier_id := NULL;
      NEW.merged_at := NULL;
      NEW.merged_by := NULL;
      NEW.archived_at := NULL;
      NEW.archived_by := NULL;
    END IF;
  ELSE
    IF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
      RAISE EXCEPTION 'Un fornitore non può passare a un''altra azienda.' USING ERRCODE = 'check_violation';
    END IF;
    IF NOT v_internal THEN
      IF NEW.status IS DISTINCT FROM OLD.status
         OR NEW.merged_into_supplier_id IS DISTINCT FROM OLD.merged_into_supplier_id
         OR NEW.merged_at IS DISTINCT FROM OLD.merged_at
         OR NEW.merged_by IS DISTINCT FROM OLD.merged_by
         OR NEW.archived_at IS DISTINCT FROM OLD.archived_at
         OR NEW.archived_by IS DISTINCT FROM OLD.archived_by THEN
        RAISE EXCEPTION 'Lo stato di un fornitore si cambia solo con Unisci, Archivia o Ripristina.' USING ERRCODE = 'check_violation';
      END IF;
      IF OLD.status <> 'active' AND NEW.name IS DISTINCT FROM OLD.name THEN
        RAISE EXCEPTION 'Un fornitore archiviato o unito non può essere rinominato: prima va ripristinato.' USING ERRCODE = 'check_violation';
      END IF;
    END IF;
  END IF;

  IF TG_OP = 'INSERT' OR public.supplier_name_key(NEW.name) IS DISTINCT FROM public.supplier_name_key(OLD.name) THEN
    SELECT s.name INTO v_other
    FROM public.supplier_aliases a
    JOIN public.suppliers s ON s.id = a.supplier_id
    WHERE a.user_id = NEW.user_id
      AND public.supplier_name_key(a.alias_name) = public.supplier_name_key(NEW.name)
      AND a.supplier_id <> NEW.id
    LIMIT 1;
    IF v_other IS NOT NULL THEN
      RAISE EXCEPTION 'Il nome «%» è già un altro nome (alias) del fornitore «%». Usa Unisci invece di creare un doppione.', NEW.name, v_other
        USING ERRCODE = 'unique_violation';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.suppliers_guard() FROM PUBLIC, anon, authenticated;

-- Scatta dopo suppliers_clean_name (ordine alfabetico): il nome è già ripulito.
DROP TRIGGER IF EXISTS suppliers_guard ON public.suppliers;
CREATE TRIGGER suppliers_guard
  BEFORE INSERT OR UPDATE ON public.suppliers
  FOR EACH ROW EXECUTE FUNCTION public.suppliers_guard();

-- 7) Rinomina: il nome scritto sugli ingressi collegati segue la scheda, il vecchio nome resta come alias
--    dello stesso fornitore e l'operazione finisce nel registro. Sostituisce la funzione della Fase 2.
CREATE OR REPLACE FUNCTION public.suppliers_rename_entries()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_count integer := 0;
  v_alias boolean := public.supplier_name_key(OLD.name) IS DISTINCT FROM public.supplier_name_key(NEW.name);
BEGIN
  UPDATE public.raw_materials r
  SET supplier_name = NEW.name
  WHERE r.supplier_id = NEW.id
    AND r.user_id = NEW.user_id
    AND r.supplier_name IS DISTINCT FROM NEW.name;
  GET DIAGNOSTICS v_count = ROW_COUNT;

  IF v_alias THEN
    -- il nuovo nome non resta anche come alias dello stesso fornitore (rinomina "all'indietro")
    DELETE FROM public.supplier_aliases a
    WHERE a.user_id = NEW.user_id
      AND a.supplier_id = NEW.id
      AND public.supplier_name_key(a.alias_name) = public.supplier_name_key(NEW.name);

    INSERT INTO public.supplier_aliases (user_id, supplier_id, alias_name, source)
    VALUES (NEW.user_id, NEW.id, OLD.name, 'rename')
    ON CONFLICT (user_id, public.supplier_name_key(alias_name)) DO NOTHING;
  END IF;

  INSERT INTO public.supplier_audit_log (user_id, actor_id, action, source_supplier_id, old_name, new_name, entries_count, details)
  VALUES (NEW.user_id, auth.uid(), 'rename', NEW.id, OLD.name, NEW.name, v_count,
          jsonb_build_object('old_name_saved_as_alias', v_alias));
  RETURN NULL;
END;
$$;

REVOKE ALL ON FUNCTION public.suppliers_rename_entries() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS suppliers_rename_entries ON public.suppliers;
CREATE TRIGGER suppliers_rename_entries
  AFTER UPDATE OF name ON public.suppliers
  FOR EACH ROW
  WHEN (OLD.name IS DISTINCT FROM NEW.name)
  EXECUTE FUNCTION public.suppliers_rename_entries();

-- 8) Collegamento automatico ingresso -> fornitore, per tutti i percorsi (titolare, operatore, modifica, OCR):
--    prima il fornitore con quel nome, poi gli alias della stessa azienda; un fornitore unito rimanda al
--    principale, uno archiviato viene riattivato; solo se il nome è davvero nuovo si crea il fornitore.
--    Sostituisce la funzione della Fase 2.
CREATE OR REPLACE FUNCTION public.raw_materials_link_supplier()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_name text := public.supplier_clean_name(NEW.supplier_name);
  v_key text;
  v_id uuid;
  v_status text;
  v_into uuid;
  v_sname text;
  v_redirected boolean := false;
  v_hops integer := 0;
BEGIN
  NEW.supplier_name := v_name;
  IF v_name IS NULL THEN
    NEW.supplier_id := NULL;
    RETURN NEW;
  END IF;
  v_key := public.supplier_name_key(v_name);

  SELECT s.id, s.status, s.merged_into_supplier_id, s.name
    INTO v_id, v_status, v_into, v_sname
  FROM public.suppliers s
  WHERE s.user_id = NEW.user_id
    AND public.supplier_name_key(s.name) = v_key
  FOR SHARE;

  IF v_id IS NULL THEN
    SELECT a.supplier_id INTO v_id
    FROM public.supplier_aliases a
    WHERE a.user_id = NEW.user_id
      AND public.supplier_name_key(a.alias_name) = v_key;

    IF v_id IS NOT NULL THEN
      v_redirected := true;
      SELECT s.status, s.merged_into_supplier_id, s.name
        INTO v_status, v_into, v_sname
      FROM public.suppliers s
      WHERE s.id = v_id
      FOR SHARE;
    END IF;
  END IF;

  IF v_id IS NULL THEN
    INSERT INTO public.suppliers (user_id, name)
    VALUES (NEW.user_id, v_name)
    ON CONFLICT (user_id, public.supplier_name_key(name)) DO NOTHING
    RETURNING id, status, merged_into_supplier_id, name INTO v_id, v_status, v_into, v_sname;

    IF v_id IS NULL THEN
      -- creato nello stesso istante da un altro salvataggio: si riusa quello
      SELECT s.id, s.status, s.merged_into_supplier_id, s.name
        INTO v_id, v_status, v_into, v_sname
      FROM public.suppliers s
      WHERE s.user_id = NEW.user_id
        AND public.supplier_name_key(s.name) = v_key
      FOR SHARE;
    END IF;
  END IF;

  -- fornitore unito: l'ingresso va sotto il principale
  WHILE v_status = 'merged' AND v_into IS NOT NULL AND v_hops < 10 LOOP
    v_id := v_into;
    v_hops := v_hops + 1;
    v_redirected := true;
    SELECT s.status, s.merged_into_supplier_id, s.name
      INTO v_status, v_into, v_sname
    FROM public.suppliers s
    WHERE s.id = v_id
    FOR SHARE;
  END LOOP;

  -- fornitore archiviato: torna attivo invece di creare un doppione
  IF v_status = 'archived' THEN
    PERFORM set_config('app.supplier_op', '1', true);
    UPDATE public.suppliers s
    SET status = 'active', archived_at = NULL, archived_by = NULL
    WHERE s.id = v_id AND s.status = 'archived';
    PERFORM set_config('app.supplier_op', '', true);

    INSERT INTO public.supplier_audit_log (user_id, actor_id, action, source_supplier_id, old_name, new_name, entries_count, details)
    VALUES (NEW.user_id, auth.uid(), 'restore', v_id, v_sname, v_sname, 0,
            jsonb_build_object('automatic', true, 'reason', 'nuovo ingresso merce con questo nome'));
  END IF;

  -- arrivato tramite alias o fornitore unito: sull'ingresso si scrive il nome del principale
  IF v_redirected AND v_sname IS NOT NULL THEN
    NEW.supplier_name := v_sname;
  END IF;

  NEW.supplier_id := v_id;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.raw_materials_link_supplier() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS raw_materials_link_supplier ON public.raw_materials;
CREATE TRIGGER raw_materials_link_supplier
  BEFORE INSERT OR UPDATE OF supplier_name ON public.raw_materials
  FOR EACH ROW EXECUTE FUNCTION public.raw_materials_link_supplier();

-- 9) Unisci: sposta tutti gli ingressi dall'origine alla destinazione, in un'unica operazione.
--    L'origine non viene cancellata: resta come fornitore unito e il suo nome diventa alias della destinazione.
--    p_field_choices: per ogni campo della scheda compilato in modo diverso sui due fornitori,
--    "source" (tieni il valore dell'origine) o "target" (tieni quello della destinazione).
CREATE OR REPLACE FUNCTION public.supplier_merge(p_source_id uuid, p_target_id uuid, p_field_choices jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_src public.suppliers%ROWTYPE;
  v_tgt public.suppliers%ROWTYPE;
  v_fields text[] := ARRAY['vat', 'fiscal_code', 'address', 'postal_code', 'city', 'province', 'phone', 'email', 'contact_person', 'notes'];
  v_f text;
  v_s text;
  v_t text;
  v_choice text;
  v_sj jsonb;
  v_tj jsonb;
  v_final jsonb := '{}'::jsonb;
  v_from_source jsonb := '[]'::jsonb;
  v_resolved jsonb := '{}'::jsonb;
  v_src_before integer;
  v_tgt_before integer;
  v_company_before integer;
  v_company_after integer;
  v_moved integer;
  v_left integer;
  v_aliases integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Per unire due fornitori serve l''accesso del titolare.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_source_id IS NULL OR p_target_id IS NULL THEN
    RAISE EXCEPTION 'Indica i due fornitori da unire.' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF p_source_id = p_target_id THEN
    RAISE EXCEPTION 'Un fornitore non può essere unito a se stesso.' USING ERRCODE = 'invalid_parameter_value';
  END IF;

  -- blocco delle due schede, sempre nello stesso ordine; solo fornitori della propria azienda
  PERFORM 1 FROM public.suppliers s
  WHERE s.id IN (p_source_id, p_target_id) AND s.user_id = v_uid
  ORDER BY s.id
  FOR UPDATE;

  SELECT * INTO v_src FROM public.suppliers s WHERE s.id = p_source_id AND s.user_id = v_uid;
  SELECT * INTO v_tgt FROM public.suppliers s WHERE s.id = p_target_id AND s.user_id = v_uid;
  IF v_src.id IS NULL OR v_tgt.id IS NULL THEN
    RAISE EXCEPTION 'Fornitore non trovato tra quelli della tua azienda.' USING ERRCODE = 'no_data_found';
  END IF;

  IF v_src.status = 'merged' AND v_src.merged_into_supplier_id = v_tgt.id THEN
    -- unione già fatta: nessun effetto
    RETURN jsonb_build_object('already_merged', true, 'moved', 0, 'source_id', v_src.id, 'target_id', v_tgt.id);
  END IF;
  IF v_src.status <> 'active' THEN
    RAISE EXCEPTION 'Il fornitore «%» è già unito o archiviato e non può essere unito di nuovo.', v_src.name USING ERRCODE = 'check_violation';
  END IF;
  IF v_tgt.status <> 'active' THEN
    RAISE EXCEPTION 'Il fornitore «%» è unito o archiviato: come principale serve un fornitore attivo.', v_tgt.name USING ERRCODE = 'check_violation';
  END IF;

  -- dati della scheda: vince il campo compilato; se sono diversi decide il titolare, campo per campo
  v_sj := to_jsonb(v_src);
  v_tj := to_jsonb(v_tgt);
  FOREACH v_f IN ARRAY v_fields LOOP
    v_s := NULLIF(btrim(v_sj ->> v_f), '');
    v_t := NULLIF(btrim(v_tj ->> v_f), '');
    IF v_s IS NOT NULL AND v_t IS NULL THEN
      v_final := v_final || jsonb_build_object(v_f, v_s);
      v_from_source := v_from_source || to_jsonb(v_f);
    ELSIF v_s IS NOT NULL AND v_t IS NOT NULL AND v_s <> v_t THEN
      v_choice := COALESCE(p_field_choices, '{}'::jsonb) ->> v_f;
      IF v_choice = 'source' THEN
        v_final := v_final || jsonb_build_object(v_f, v_s);
      ELSIF v_choice = 'target' THEN
        v_final := v_final || jsonb_build_object(v_f, v_t);
      ELSE
        RAISE EXCEPTION 'I due fornitori hanno valori diversi nel campo «%»: scegli quale tenere.', v_f USING ERRCODE = 'invalid_parameter_value';
      END IF;
      v_resolved := v_resolved || jsonb_build_object(v_f, jsonb_build_object('choice', v_choice, 'source', v_s, 'target', v_t));
    ELSE
      v_final := v_final || jsonb_build_object(v_f, v_t);
    END IF;
  END LOOP;

  SELECT count(*) INTO v_company_before FROM public.raw_materials r WHERE r.user_id = v_uid;
  SELECT count(*) INTO v_src_before FROM public.raw_materials r WHERE r.user_id = v_uid AND r.supplier_id = v_src.id;
  SELECT count(*) INTO v_tgt_before FROM public.raw_materials r WHERE r.user_id = v_uid AND r.supplier_id = v_tgt.id;

  -- ingressi: nuovo collegamento e nome del principale
  UPDATE public.raw_materials r
  SET supplier_id = v_tgt.id, supplier_name = v_tgt.name
  WHERE r.user_id = v_uid AND r.supplier_id = v_src.id;
  GET DIAGNOSTICS v_moved = ROW_COUNT;

  -- alias: quelli dell'origine passano al principale, più il nome dell'origine
  UPDATE public.supplier_aliases a SET supplier_id = v_tgt.id WHERE a.user_id = v_uid AND a.supplier_id = v_src.id;
  GET DIAGNOSTICS v_aliases = ROW_COUNT;
  INSERT INTO public.supplier_aliases (user_id, supplier_id, alias_name, source)
  VALUES (v_uid, v_tgt.id, v_src.name, 'merge')
  ON CONFLICT (user_id, public.supplier_name_key(alias_name)) DO NOTHING;

  PERFORM set_config('app.supplier_op', '1', true);
  -- fornitori già uniti all'origine: ora puntano direttamente al principale
  UPDATE public.suppliers s SET merged_into_supplier_id = v_tgt.id
  WHERE s.user_id = v_uid AND s.merged_into_supplier_id = v_src.id;
  -- l'origine resta nel database come fornitore unito
  UPDATE public.suppliers s
  SET status = 'merged', merged_into_supplier_id = v_tgt.id, merged_at = now(), merged_by = v_uid,
      archived_at = NULL, archived_by = NULL
  WHERE s.id = v_src.id;
  UPDATE public.suppliers s
  SET vat = v_final ->> 'vat',
      fiscal_code = v_final ->> 'fiscal_code',
      address = v_final ->> 'address',
      postal_code = v_final ->> 'postal_code',
      city = v_final ->> 'city',
      province = v_final ->> 'province',
      phone = v_final ->> 'phone',
      email = v_final ->> 'email',
      contact_person = v_final ->> 'contact_person',
      notes = v_final ->> 'notes'
  WHERE s.id = v_tgt.id;
  PERFORM set_config('app.supplier_op', '', true);

  -- controlli finali: nessun ingresso rimasto sull'origine o perso, totale dell'azienda invariato
  SELECT count(*) INTO v_left FROM public.raw_materials r WHERE r.supplier_id = v_src.id;
  SELECT count(*) INTO v_company_after FROM public.raw_materials r WHERE r.user_id = v_uid;
  IF v_left <> 0 OR v_moved <> v_src_before OR v_company_after <> v_company_before THEN
    RAISE EXCEPTION 'Unione annullata: il controllo sugli ingressi non torna (spostati %, attesi %, rimasti %).', v_moved, v_src_before, v_left;
  END IF;

  INSERT INTO public.supplier_audit_log (user_id, actor_id, action, source_supplier_id, target_supplier_id, old_name, new_name, entries_count, details)
  VALUES (v_uid, v_uid, 'merge', v_src.id, v_tgt.id, v_src.name, v_tgt.name, v_moved,
          jsonb_build_object(
            'source_entries_before', v_src_before,
            'target_entries_before', v_tgt_before,
            'target_entries_after', v_tgt_before + v_moved,
            'company_entries_total', v_company_after,
            'field_choices', v_resolved,
            'fields_taken_from_source', v_from_source,
            'aliases_moved', v_aliases));

  RETURN jsonb_build_object(
    'already_merged', false,
    'moved', v_moved,
    'source_id', v_src.id,
    'target_id', v_tgt.id,
    'target_entries_after', v_tgt_before + v_moved,
    'company_entries_total', v_company_after);
END;
$$;

REVOKE ALL ON FUNCTION public.supplier_merge(uuid, uuid, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.supplier_merge(uuid, uuid, jsonb) TO authenticated, service_role;

-- 10) Archivia: solo fornitori senza ingressi collegati. La voce resta nel database.
CREATE OR REPLACE FUNCTION public.supplier_archive(p_supplier_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_sup public.suppliers%ROWTYPE;
  v_entries integer;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Per archiviare un fornitore serve l''accesso del titolare.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO v_sup FROM public.suppliers s WHERE s.id = p_supplier_id AND s.user_id = v_uid FOR UPDATE;
  IF v_sup.id IS NULL THEN
    RAISE EXCEPTION 'Fornitore non trovato tra quelli della tua azienda.' USING ERRCODE = 'no_data_found';
  END IF;
  IF v_sup.status = 'archived' THEN
    RETURN jsonb_build_object('already_archived', true, 'supplier_id', v_sup.id);
  END IF;
  IF v_sup.status = 'merged' THEN
    RAISE EXCEPTION 'Il fornitore «%» è già unito a un altro fornitore.', v_sup.name USING ERRCODE = 'check_violation';
  END IF;

  SELECT count(*) INTO v_entries FROM public.raw_materials r WHERE r.supplier_id = v_sup.id;
  IF v_entries > 0 THEN
    RAISE EXCEPTION 'Il fornitore «%» ha % ingressi collegati e non può essere archiviato. Usa Unisci o Rinomina.', v_sup.name, v_entries
      USING ERRCODE = 'check_violation';
  END IF;

  PERFORM set_config('app.supplier_op', '1', true);
  UPDATE public.suppliers s SET status = 'archived', archived_at = now(), archived_by = v_uid WHERE s.id = v_sup.id;
  PERFORM set_config('app.supplier_op', '', true);

  INSERT INTO public.supplier_audit_log (user_id, actor_id, action, source_supplier_id, old_name, new_name, entries_count, details)
  VALUES (v_uid, v_uid, 'archive', v_sup.id, v_sup.name, v_sup.name, 0, '{}'::jsonb);

  RETURN jsonb_build_object('already_archived', false, 'supplier_id', v_sup.id);
END;
$$;

REVOKE ALL ON FUNCTION public.supplier_archive(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.supplier_archive(uuid) TO authenticated, service_role;

-- 11) Ripristina: un fornitore archiviato torna nella lista attiva.
CREATE OR REPLACE FUNCTION public.supplier_restore(p_supplier_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_sup public.suppliers%ROWTYPE;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Per ripristinare un fornitore serve l''accesso del titolare.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO v_sup FROM public.suppliers s WHERE s.id = p_supplier_id AND s.user_id = v_uid FOR UPDATE;
  IF v_sup.id IS NULL THEN
    RAISE EXCEPTION 'Fornitore non trovato tra quelli della tua azienda.' USING ERRCODE = 'no_data_found';
  END IF;
  IF v_sup.status = 'active' THEN
    RETURN jsonb_build_object('already_active', true, 'supplier_id', v_sup.id);
  END IF;
  IF v_sup.status = 'merged' THEN
    RAISE EXCEPTION 'Il fornitore «%» è unito a un altro fornitore e non si ripristina: i suoi ingressi sono sotto il principale.', v_sup.name
      USING ERRCODE = 'check_violation';
  END IF;

  PERFORM set_config('app.supplier_op', '1', true);
  UPDATE public.suppliers s SET status = 'active', archived_at = NULL, archived_by = NULL WHERE s.id = v_sup.id;
  PERFORM set_config('app.supplier_op', '', true);

  INSERT INTO public.supplier_audit_log (user_id, actor_id, action, source_supplier_id, old_name, new_name, entries_count, details)
  VALUES (v_uid, v_uid, 'restore', v_sup.id, v_sup.name, v_sup.name, 0, jsonb_build_object('automatic', false));

  RETURN jsonb_build_object('already_active', false, 'supplier_id', v_sup.id);
END;
$$;

REVOKE ALL ON FUNCTION public.supplier_restore(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.supplier_restore(uuid) TO authenticated, service_role;
