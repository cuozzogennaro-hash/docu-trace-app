CREATE OR REPLACE FUNCTION public.consulente_client_names()
RETURNS TABLE (client_id uuid, business_name text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p.id, btrim(c.business_name)
  FROM public.profiles p
  JOIN public.company_settings c ON c.user_id = p.id
  WHERE auth.uid() IS NOT NULL
    AND p.consulente_id = auth.uid()
    AND public.has_role(auth.uid(), 'consulente')
    AND NULLIF(btrim(c.business_name), '') IS NOT NULL;
$$;
REVOKE ALL ON FUNCTION public.consulente_client_names() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.consulente_client_names() TO authenticated;