-- ============================================================================
-- NON APPLICATA — in attesa dell'ok esplicito del titolare.
-- Anteprima e app pubblicata condividono lo stesso database: applicare questo
-- file ha effetto immediato anche sull'app online. Da applicare byte per byte
-- con lo strumento di migration del progetto (diventerà 0003_closure_days).
-- ============================================================================
-- Giorni di chiusura e ferie.
-- - closure_weekly_rules: chiusura settimanale a versioni. Ogni modifica vale
--   da oggi (Europe/Rome) in avanti: per una data D si applica la versione con
--   valid_from più recente <= D, quindi il passato non viene mai riscritto.
-- - closure_periods: periodi di chiusura/ferie con date inclusive.
-- Nessun record di temperatura o sanificazione viene creato da questa migration
-- né dalle regole di chiusura.

-- 1) Chiusura settimanale (giorni ISO: 1 = lunedì … 7 = domenica)
CREATE TABLE public.closure_weekly_rules (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  weekdays smallint[] NOT NULL DEFAULT '{}',
  valid_from date NOT NULL DEFAULT ((now() AT TIME ZONE 'Europe/Rome')::date),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT closure_weekly_rules_user_valid_from_key UNIQUE (user_id, valid_from),
  CONSTRAINT closure_weekly_rules_weekdays_check
    CHECK (weekdays <@ ARRAY[1,2,3,4,5,6,7]::smallint[])
);

-- Niente DELETE: le versioni passate sono lo storico e non si cancellano.
GRANT SELECT, INSERT, UPDATE ON public.closure_weekly_rules TO authenticated;
GRANT ALL ON public.closure_weekly_rules TO service_role;
ALTER TABLE public.closure_weekly_rules ENABLE ROW LEVEL SECURITY;

CREATE POLICY "closure_weekly_rules select own" ON public.closure_weekly_rules
  FOR SELECT TO authenticated USING (user_id = (select auth.uid()));
CREATE POLICY "closure_weekly_rules insert own" ON public.closure_weekly_rules
  FOR INSERT TO authenticated WITH CHECK (user_id = (select auth.uid()));
CREATE POLICY "closure_weekly_rules update own" ON public.closure_weekly_rules
  FOR UPDATE TO authenticated
  USING (user_id = (select auth.uid())) WITH CHECK (user_id = (select auth.uid()));

-- La data di decorrenza la decide il database (oggi, Europe/Rome), mai il client.
-- Si può correggere solo la versione creata oggi; quelle precedenti sono bloccate.
CREATE OR REPLACE FUNCTION public.enforce_closure_weekly_rule()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_today date := (now() AT TIME ZONE 'Europe/Rome')::date;
BEGIN
  IF coalesce(auth.role(), '') NOT IN ('anon', 'authenticated') THEN
    RETURN NEW; -- manutenzione interna del backend
  END IF;
  IF TG_OP = 'INSERT' THEN
    NEW.valid_from := v_today;
    NEW.created_at := now();
    NEW.updated_at := now();
    RETURN NEW;
  END IF;
  IF OLD.valid_from <> v_today THEN
    RAISE EXCEPTION 'Chiusura settimanale: le regole dei giorni passati non sono modificabili.'
      USING ERRCODE = 'check_violation';
  END IF;
  NEW.user_id := OLD.user_id;
  NEW.valid_from := OLD.valid_from;
  NEW.created_at := OLD.created_at;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER closure_weekly_rules_enforce
  BEFORE INSERT OR UPDATE ON public.closure_weekly_rules
  FOR EACH ROW EXECUTE FUNCTION public.enforce_closure_weekly_rule();

-- 2) Periodi di chiusura / ferie (inizio e fine inclusi)
CREATE TABLE public.closure_periods (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  start_date date NOT NULL,
  end_date date NOT NULL,
  label text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT closure_periods_dates_check CHECK (end_date >= start_date),
  CONSTRAINT closure_periods_label_check CHECK (label IS NULL OR char_length(label) <= 60)
);
CREATE INDEX closure_periods_user_start_idx ON public.closure_periods (user_id, start_date);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.closure_periods TO authenticated;
GRANT ALL ON public.closure_periods TO service_role;
ALTER TABLE public.closure_periods ENABLE ROW LEVEL SECURITY;

CREATE POLICY "closure_periods select own" ON public.closure_periods
  FOR SELECT TO authenticated USING (user_id = (select auth.uid()));
CREATE POLICY "closure_periods insert own" ON public.closure_periods
  FOR INSERT TO authenticated WITH CHECK (user_id = (select auth.uid()));
CREATE POLICY "closure_periods update own" ON public.closure_periods
  FOR UPDATE TO authenticated
  USING (user_id = (select auth.uid())) WITH CHECK (user_id = (select auth.uid()));
CREATE POLICY "closure_periods delete own" ON public.closure_periods
  FOR DELETE TO authenticated USING (user_id = (select auth.uid()));

-- Niente retroattività, con l'orologio del database (Europe/Rome):
-- - un nuovo periodo non può iniziare prima di oggi;
-- - un periodo non ancora iniziato si può modificare o eliminare;
-- - un periodo già iniziato non si elimina né si accorcia: si può solo
--   posticipare la data di fine, finché non è concluso;
-- - un periodo concluso non si tocca;
-- - i periodi della stessa azienda non possono sovrapporsi.
CREATE OR REPLACE FUNCTION public.enforce_closure_period()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  v_today date := (now() AT TIME ZONE 'Europe/Rome')::date;
BEGIN
  IF coalesce(auth.role(), '') NOT IN ('anon', 'authenticated') THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW; -- manutenzione interna del backend
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF OLD.start_date <= v_today THEN
      RAISE EXCEPTION 'Periodo di chiusura già iniziato o concluso: non può essere eliminato.'
        USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'INSERT' THEN
    NEW.created_at := now();
    NEW.updated_at := now();
    IF NEW.start_date < v_today THEN
      RAISE EXCEPTION 'Un periodo di chiusura non può iniziare nel passato.'
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    NEW.user_id := OLD.user_id;
    NEW.created_at := OLD.created_at;
    NEW.updated_at := now();
    IF OLD.start_date > v_today THEN
      IF NEW.start_date < v_today THEN
        RAISE EXCEPTION 'Un periodo di chiusura non può iniziare nel passato.'
          USING ERRCODE = 'check_violation';
      END IF;
    ELSIF OLD.end_date < v_today THEN
      RAISE EXCEPTION 'Periodo di chiusura concluso: non è più modificabile.'
        USING ERRCODE = 'check_violation';
    ELSIF NEW.start_date <> OLD.start_date
       OR NEW.label IS DISTINCT FROM OLD.label
       OR NEW.end_date < OLD.end_date THEN
      RAISE EXCEPTION 'Periodo di chiusura già iniziato: si può solo posticipare la data di fine.'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.closure_periods p
    WHERE p.user_id = NEW.user_id
      AND p.id <> NEW.id
      AND p.start_date <= NEW.end_date
      AND p.end_date >= NEW.start_date
  ) THEN
    RAISE EXCEPTION 'Il periodo si sovrappone a un altro periodo di chiusura.'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER closure_periods_enforce
  BEFORE INSERT OR UPDATE OR DELETE ON public.closure_periods
  FOR EACH ROW EXECUTE FUNCTION public.enforce_closure_period();

-- 3) Regola unica "giorno chiuso" lato server, per i processi interni
--    (es. promemoria). Non richiamabile dall'app.
CREATE OR REPLACE FUNCTION public.is_closed_day(p_user_id uuid, p_date date)
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.closure_periods p
    WHERE p.user_id = p_user_id AND p_date BETWEEN p.start_date AND p.end_date
  ) OR COALESCE((
    SELECT extract(isodow FROM p_date)::smallint = ANY (r.weekdays)
    FROM public.closure_weekly_rules r
    WHERE r.user_id = p_user_id AND r.valid_from <= p_date
    ORDER BY r.valid_from DESC
    LIMIT 1
  ), false);
$$;
REVOKE EXECUTE ON FUNCTION public.is_closed_day(uuid, date) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_closed_day(uuid, date) TO service_role;

-- 4) Sola lettura per l'accesso operatore (stesso modello di operator_company):
--    l'operatore vede se l'attività è chiusa, non può modificare nulla.
CREATE OR REPLACE FUNCTION public.operator_closures(p_operator_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_admin uuid;
BEGIN
  SELECT user_id INTO v_admin FROM public.operators WHERE id = p_operator_id AND is_active = true;
  IF v_admin IS NULL THEN
    RETURN jsonb_build_object('ok', false);
  END IF;
  RETURN jsonb_build_object(
    'ok', true,
    'weekly_rules', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('weekdays', r.weekdays, 'valid_from', r.valid_from) ORDER BY r.valid_from)
      FROM public.closure_weekly_rules r WHERE r.user_id = v_admin
    ), '[]'::jsonb),
    'periods', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', p.id, 'start_date', p.start_date, 'end_date', p.end_date, 'label', p.label
      ) ORDER BY p.start_date)
      FROM public.closure_periods p WHERE p.user_id = v_admin
    ), '[]'::jsonb)
  );
END;
$$;
