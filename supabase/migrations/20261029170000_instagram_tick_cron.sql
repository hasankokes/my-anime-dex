-- Instagram automation (github.com/hasankokes/myanimedex-social): trigger its GitHub workflows
-- at the publishing times. GitHub's own cron skips/delays most runs on that repo; pg_cron is exact.
-- Schedule (UTC): stories Mon–Fri 14:00, posts/reels daily 19:00, each retried at +35 and +70 min
-- (the Tick workflow is idempotent: nothing due -> no-op); weekly preview Sunday 12:00.
-- The GitHub token (fine-grained, Actions: read & write on that repo only) lives in Vault as
-- 'myanimedex_social_dispatch' — never in this file. Without it the jobs do nothing.
-- Touches no app tables; everything lives in the private schema `automation`.
create extension if not exists pg_net with schema extensions;

create schema if not exists automation;
revoke all on schema automation from public, anon, authenticated;

create or replace function automation.dispatch_github_workflow(workflow text)
returns void
language plpgsql
set search_path = ''
as $fn$
declare
  token text;
begin
  select decrypted_secret into token from vault.decrypted_secrets where name = 'myanimedex_social_dispatch';
  if token is null then
    return;  -- secret not stored yet: do nothing
  end if;
  perform net.http_post(
    url := 'https://api.github.com/repos/hasankokes/myanimedex-social/actions/workflows/' || workflow || '/dispatches',
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || token,
      'Accept', 'application/vnd.github+json',
      'X-GitHub-Api-Version', '2022-11-28',
      'User-Agent', 'myanimedex-supabase-cron'
    ),
    body := '{"ref":"main"}'::jsonb,
    timeout_milliseconds := 10000
  );
end
$fn$;
revoke all on function automation.dispatch_github_workflow(text) from public, anon, authenticated;

do $do$
declare
  j record;
begin
  for j in select jobname from cron.job where jobname like 'instagram-%' loop
    perform cron.unschedule(j.jobname);
  end loop;
end
$do$;

select cron.schedule('instagram-story',          '0 14 * * 1-5', $$select automation.dispatch_github_workflow('tick.yml')$$);
select cron.schedule('instagram-story-retry-1',  '35 14 * * 1-5', $$select automation.dispatch_github_workflow('tick.yml')$$);
select cron.schedule('instagram-story-retry-2',  '10 15 * * 1-5', $$select automation.dispatch_github_workflow('tick.yml')$$);
select cron.schedule('instagram-evening',        '0 19 * * *',   $$select automation.dispatch_github_workflow('tick.yml')$$);
select cron.schedule('instagram-evening-retry-1','35 19 * * *',  $$select automation.dispatch_github_workflow('tick.yml')$$);
select cron.schedule('instagram-evening-retry-2','10 20 * * *',  $$select automation.dispatch_github_workflow('tick.yml')$$);
select cron.schedule('instagram-weekly-preview', '0 12 * * 0',   $$select automation.dispatch_github_workflow('weekly-preview.yml')$$);
