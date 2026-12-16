-- NON APPLICATA. Da applicare solo con ok esplicito del titolare.
-- Recupero registrazioni mancanti di temperature e sanificazioni.
-- I registri hanno solo la data dell'evento (event_date): finestra a granularità
-- di data = oggi e le 3 date precedenti (fuso Europe/Rome), mai date future.

-- 1) Controllo su ogni INSERT fatto dall'app (ruoli anon/authenticated),
--    incluse le funzioni operatore. Usa l'orologio del database, non del client.
--    recorded_at è sempre l'istante reale di inserimento: non può essere retrodatato.
CREATE OR REPLACE FUNCTION public.enforce_record_entry_window()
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
  NEW.recorded_at := now();
  IF NEW.event_date > v_today THEN
    RAISE EXCEPTION 'Registrazione rifiutata: non è possibile registrare una data futura.'
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.event_date < v_today - 3 THEN
    RAISE EXCEPTION 'Registrazione rifiutata: si possono recuperare solo gli ultimi 3 giorni.'
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS temperatures_entry_window ON public.temperatures;
CREATE TRIGGER temperatures_entry_window
  BEFORE INSERT ON public.temperatures
  FOR EACH ROW EXECUTE FUNCTION public.enforce_record_entry_window();

DROP TRIGGER IF EXISTS sanitations_entry_window ON public.sanitations;
CREATE TRIGGER sanitations_entry_window
  BEFORE INSERT ON public.sanitations
  FOR EACH ROW EXECUTE FUNCTION public.enforce_record_entry_window();

-- 2) Accesso operatore con PIN: solo la giornata corrente.
--    Accettata anche CURRENT_DATE (UTC), che è il valore predefinito usato oggi
--    dall'app operatore: tra mezzanotte e le 01/02 di Roma è ancora "ieri".
CREATE OR REPLACE FUNCTION public.operator_record_sanitation(p_operator_id uuid, p_pin text, p_asset_id uuid, p_event_date date DEFAULT CURRENT_DATE)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
  v_op record;
  v_expected text;
  v_product text;
  v_id uuid;
BEGIN
  SELECT id, name, user_id, pin_hash, is_active
  INTO v_op
  FROM public.operators WHERE id = p_operator_id LIMIT 1;

  IF NOT FOUND OR NOT v_op.is_active THEN
    RETURN jsonb_build_object('ok', false, 'error', 'operator');
  END IF;

  v_expected := encode(extensions.digest(v_op.user_id::text || '::' || p_pin, 'sha256'), 'hex');
  IF v_expected <> v_op.pin_hash THEN
    RETURN jsonb_build_object('ok', false, 'error', 'pin');
  END IF;

  IF p_event_date IS NULL
     OR (p_event_date <> (now() AT TIME ZONE 'Europe/Rome')::date AND p_event_date <> CURRENT_DATE) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'date');
  END IF;

  SELECT cleaning_product INTO v_product FROM public.assets
  WHERE id = p_asset_id AND user_id = v_op.user_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'asset');
  END IF;

  INSERT INTO public.sanitations (user_id, asset_id, event_date, operator, operator_id, product_used)
  VALUES (v_op.user_id, p_asset_id, p_event_date, v_op.name, v_op.id, v_product)
  RETURNING id INTO v_id;

  RETURN jsonb_build_object('ok', true, 'id', v_id);
END;
$function$;

CREATE OR REPLACE FUNCTION public.operator_record_temperature(p_operator_id uuid, p_pin text, p_asset_id uuid, p_temperature numeric, p_event_date date DEFAULT CURRENT_DATE)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
  v_op record;
  v_expected text;
  v_id uuid;
BEGIN
  SELECT id, name, user_id, pin_hash, is_active
  INTO v_op
  FROM public.operators WHERE id = p_operator_id LIMIT 1;

  IF NOT FOUND OR NOT v_op.is_active THEN
    RETURN jsonb_build_object('ok', false, 'error', 'operator');
  END IF;

  v_expected := encode(extensions.digest(v_op.user_id::text || '::' || p_pin, 'sha256'), 'hex');
  IF v_expected <> v_op.pin_hash THEN
    RETURN jsonb_build_object('ok', false, 'error', 'pin');
  END IF;

  IF p_event_date IS NULL
     OR (p_event_date <> (now() AT TIME ZONE 'Europe/Rome')::date AND p_event_date <> CURRENT_DATE) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'date');
  END IF;

  PERFORM 1 FROM public.assets WHERE id = p_asset_id AND user_id = v_op.user_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'asset');
  END IF;

  INSERT INTO public.temperatures (user_id, asset_id, event_date, temperature, operator, operator_id)
  VALUES (v_op.user_id, p_asset_id, p_event_date, p_temperature, v_op.name, v_op.id)
  RETURNING id INTO v_id;

  RETURN jsonb_build_object('ok', true, 'id', v_id);
END;
$function$;
