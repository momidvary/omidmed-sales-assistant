begin;

-- A search stopped by the OpenAI account (no credit, rate limit) is not a real
-- search: the app deletes its reserved row so the place is retried first.
grant delete on public.prospect_search_log to service_role;

-- Rows left by the 12 Dec 2026 run that kept retrying after the OpenAI credit ran out.
delete from public.prospect_search_log
where failed and found = 0 and searched_at < now() - interval '15 minutes';

commit;
