-- Runs your personal WhatsApp agent from Supabase: every 30 seconds, ask the deployed backend to fetch and
-- answer new messages. Run once in the Supabase SQL editor (or via the Supabase MCP), after
-- WHATSAPP_AGENT_API_KEY and WHATSAPP_POLL_SECRET are set on the backend.
--
-- Replace <API_HOST> with your backend's host (e.g. cortexai-api.vercel.app) and <POLL_SECRET> with the same
-- value as WHATSAPP_POLL_SECRET. The secret is kept in Supabase Vault, not in the job's text.

create extension if not exists pg_cron;
create extension if not exists pg_net;

select vault.create_secret('<POLL_SECRET>', 'cortexai_whatsapp_poll_secret');

select cron.schedule(
  'cortexai-whatsapp-agent-poll',
  '30 seconds',
  $$
  select net.http_post(
    url := 'https://<API_HOST>/api/v1/whatsapp/agent/poll',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'X-Poll-Secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cortexai_whatsapp_poll_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 40000
  );
  $$
);

-- To pause it:   select cron.unschedule('cortexai-whatsapp-agent-poll');
-- Recent runs:   select status, return_message, start_time from cron.job_run_details order by start_time desc limit 10;
-- HTTP results:  select status_code, content::text, created from net._http_response order by created desc limit 10;
