-- NON APPLICATA: in attesa dell'ok esplicito del titolare (database condiviso tra anteprima e produzione).
-- Fornitori, Fase 2: scheda fornitore, anti-duplicato per azienda, collegamento automatico degli ingressi merce, riempimento dello storico.
-- Rieseguibile senza effetti doppi. Non cancella dati. Da applicare PRIMA di pubblicare il frontend della Fase 2.

-- 1) Nome ripulito (spazi multipli ridotti a uno, niente spazi agli estremi; NULL se vuoto) e chiave di confronto (minuscolo).
CREATE OR REPLACE FUNCTION public.supplier_clean_name(p_name text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path TO ''
AS $$
  SELECT NULLIF(btrim(regexp_replace(p_name, '\s+', ' ', 'g')), '');
$$;

CREATE OR REPLACE FUNCTION public.supplier_name_key(p_name text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path TO ''
AS $$
  SELECT lower(public.supplier_clean_name(p_name));
$$;

-- 2) Scheda fornitore: dati aziendali tutti facoltativi (nome e partita IVA "vat" esistono già).
ALTER TABLE public.suppliers
  ADD COLUMN IF NOT EXISTS address text,
  ADD COLUMN IF NOT EXISTS postal_code text,
  ADD COLUMN IF NOT EXISTS city text,
  ADD COLUMN IF NOT EXISTS province text,
  ADD COLUMN IF NOT EXISTS fiscal_code text,
  ADD COLUMN IF NOT EXISTS phone text,
  ADD COLUMN IF NOT EXISTS email text,
  ADD COLUMN IF NOT EXISTS contact_person text,
  ADD COLUMN IF NOT EXISTS notes text;

-- 3) Un solo fornitore per azienda con lo stesso nome (a meno di spazi e maiuscole).
CREATE UNIQUE INDEX IF NOT EXISTS suppliers_user_name_key_idx
  ON public.suppliers (user_id, public.supplier_name_key(name));

CREATE INDEX IF NOT EXISTS raw_materials_supplier_id_idx
  ON public.raw_materials (supplier_id);

-- 4) Storico: un fornitore per ogni nome distinto (scrittura più usata), per azienda.
INSERT INTO public.suppliers (user_id, name)
SELECT DISTINCT ON (g.user_id, g.name_key) g.user_id, g.clean_name
FROM (
  SELECT r.user_id,
         public.supplier_clean_name(r.supplier_name) AS clean_name,
         public.supplier_name_key(r.supplier_name) AS name_key,
         count(*) AS n
  FROM public.raw_materials r
  WHERE public.supplier_clean_name(r.supplier_name) IS NOT NULL
  GROUP BY 1, 2, 3
) g
ORDER BY g.user_id, g.name_key, g.n DESC, g.clean_name
ON CONFLICT (user_id, public.supplier_name_key(name)) DO NOTHING;

-- 5) Storico: collega gli ingressi senza fornitore collegato e ripulisce il nome scritto (solo spazi).
UPDATE public.raw_materials r
SET supplier_id = COALESCE(r.supplier_id, s.id),
    supplier_name = public.supplier_clean_name(r.supplier_name)
FROM public.suppliers s
WHERE s.user_id = r.user_id
  AND public.supplier_name_key(s.name) = public.supplier_name_key(r.supplier_name)
  AND (r.supplier_id IS NULL OR r.supplier_name IS DISTINCT FROM public.supplier_clean_name(r.supplier_name));

-- 6) Da qui in poi: ogni ingresso salvato o modificato nel nome fornitore viene collegato al fornitore
--    con lo stesso nome; se non esiste, il fornitore viene creato con il solo nome.
--    Vale per tutti i percorsi di salvataggio (titolare, operatore, modifica).
CREATE OR REPLACE FUNCTION public.raw_materials_link_supplier()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $$
DECLARE
  v_name text := public.supplier_clean_name(NEW.supplier_name);
  v_id uuid;
BEGIN
  NEW.supplier_name := v_name;
  IF v_name IS NULL THEN
    NEW.supplier_id := NULL;
    RETURN NEW;
  END IF;

  SELECT s.id INTO v_id
  FROM public.suppliers s
  WHERE s.user_id = NEW.user_id
    AND public.supplier_name_key(s.name) = public.supplier_name_key(v_name);

  IF v_id IS NULL THEN
    INSERT INTO public.suppliers (user_id, name)
    VALUES (NEW.user_id, v_name)
    ON CONFLICT (user_id, public.supplier_name_key(name)) DO NOTHING
    RETURNING id INTO v_id;

    IF v_id IS NULL THEN
      -- creato nello stesso istante da un altro salvataggio: si riusa quello
      SELECT s.id INTO v_id
      FROM public.suppliers s
      WHERE s.user_id = NEW.user_id
        AND public.supplier_name_key(s.name) = public.supplier_name_key(v_name);
    END IF;
  END IF;

  NEW.supplier_id := v_id;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS raw_materials_link_supplier ON public.raw_materials;
CREATE TRIGGER raw_materials_link_supplier
  BEFORE INSERT OR UPDATE OF supplier_name ON public.raw_materials
  FOR EACH ROW EXECUTE FUNCTION public.raw_materials_link_supplier();

-- 7) Scheda fornitore: nome sempre ripulito e mai vuoto.
CREATE OR REPLACE FUNCTION public.suppliers_clean_name()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $$
BEGIN
  NEW.name := public.supplier_clean_name(NEW.name);
  IF NEW.name IS NULL THEN
    RAISE EXCEPTION 'Il nome del fornitore è obbligatorio.' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS suppliers_clean_name ON public.suppliers;
CREATE TRIGGER suppliers_clean_name
  BEFORE INSERT OR UPDATE OF name ON public.suppliers
  FOR EACH ROW EXECUTE FUNCTION public.suppliers_clean_name();

-- 8) Rinomina di un fornitore: il nome scritto sugli ingressi collegati segue quello della scheda.
CREATE OR REPLACE FUNCTION public.suppliers_rename_entries()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $$
BEGIN
  UPDATE public.raw_materials r
  SET supplier_name = NEW.name
  WHERE r.supplier_id = NEW.id
    AND r.supplier_name IS DISTINCT FROM NEW.name;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS suppliers_rename_entries ON public.suppliers;
CREATE TRIGGER suppliers_rename_entries
  AFTER UPDATE OF name ON public.suppliers
  FOR EACH ROW
  WHEN (OLD.name IS DISTINCT FROM NEW.name)
  EXECUTE FUNCTION public.suppliers_rename_entries();
