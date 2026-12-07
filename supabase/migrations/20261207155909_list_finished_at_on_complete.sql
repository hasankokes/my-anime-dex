/*
  # Record when a list entry is completed

  user_anime_list.finished_at was only filled by MAL / AniList imports. From now on it is set to
  today when an entry's status changes to 'completed' and it has no date yet, so the year recap
  (and future stats) know when anime were finished.

  Only status *changes* on UPDATE are stamped. INSERTs are left alone on purpose: imports and backup
  restores insert completed rows whose real date is unknown, and stamping them with today's date
  would make old anime look finished this year. For an anime added directly as completed, the recap
  falls back to created_at.
*/

CREATE OR REPLACE FUNCTION private.set_list_finished_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO ''
AS $function$
BEGIN
  IF NEW.status = 'completed'
     AND OLD.status IS DISTINCT FROM 'completed'
     AND NEW.finished_at IS NULL THEN
    NEW.finished_at := (now() AT TIME ZONE 'utc')::date;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS set_finished_at_on_complete ON public.user_anime_list;
CREATE TRIGGER set_finished_at_on_complete
  BEFORE UPDATE OF status ON public.user_anime_list
  FOR EACH ROW EXECUTE FUNCTION private.set_list_finished_at();
