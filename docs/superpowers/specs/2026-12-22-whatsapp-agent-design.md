# WhatsApp Agent: design

## Intent
Anyone who messages the business's WhatsApp number gets answers drawn from the indexed documents (any kind,
any knowledge base), through the official Meta WhatsApp Cloud API. The owner runs it from a WhatsApp section
of the dashboard. It reuses the existing Gemini, retrieval, vector store and database: no second server or database.

## Goals
- Connection: phone number ID, access token, App Secret, verify token; webhook URL to paste into Meta; "Check connection".
- Agent: on/off, welcome message, which knowledge bases it may search (none selected = it can't answer),
  handover keywords and message, optional handover after two "not found" answers in a row.
- Conversations: contacts with status (AI, Needs human, Human); thread with sources; staff reply box;
  Take over / Hand back to AI. Staff replies only inside Meta's 24-hour window.
- Test: a chat that runs the exact reply logic without sending anything to WhatsApp.
- Analytics: messages per day (14 days), contacts, answered / not found / handed over / staff / errors, average reply time.

## Non-goals
Message templates, media answers (voice/images get a polite "text only" reply), multiple phone numbers,
Meta Embedded Signup, broadcasts.

## Anti-goals
- Answering from knowledge bases the owner didn't select.
- Accepting webhook calls that don't carry Meta's signature.
- Showing saved secrets back in the dashboard.

## Constraints
- The webhook is public (Meta can't send the app password); it is authenticated by X-Hub-Signature-256 with the App Secret.
- Vercel stops work once a response is sent, so the reply is generated inside the webhook request.
  Meta retries unacknowledged webhooks: inbound messages are de-duplicated by WhatsApp message ID (unique index).
- Gemini free-tier quota is shared with the web chat; on errors the contact gets a "busy, try again" reply.

## Approaches
1. **Chosen: reuse conversations/messages tables** with added columns (channel, wa_id, contact_name, status on
   conversations; kind, wa_message_id, response_ms on messages). Settings in the existing settings table.
   One reply function shared by the webhook and the Test tab.
2. Separate whatsapp_* tables: cleaner split but duplicates message/source storage and citation code.
3. Queue + worker for replies: survives slow Gemini calls, but needs infrastructure the app doesn't have on Vercel.

## Decided with the owner
Public access (no allowlist); any documents; the owner chooses the knowledge bases.

## Left to the builder
Exact UI layout, Graph API version constant, greeting detection, analytics query shape.

## Addendum: personal agent (WhatsApp Agent Platform), decided 2026-12-22
The owner also has a WhatsApp Agent Platform key (WhatsApp → Settings → Agents). Per Meta's developer manual
(v1, 25 Aug 2026) that agent can only chat with its creator, and messages are fetched by long-poll
(`GET https://api.whatsapp.com/agent/v1/updates`, ≤25 s, 15 polls/min, one poller at a time), with no webhook.
- Decided by the owner: keep the Business Cloud API for the public, and add the agent as a second channel ("wa_agent")
  for the owner's own chats, sharing the reply logic, knowledge-base selection, history, Test and Analytics.
- Decided by the owner: a Supabase pg_cron job calls `POST /api/v1/whatsapp/agent/poll` every 30 s
  (authenticated by `WHATSAPP_POLL_SECRET`, kept in Supabase Vault); each call listens for up to 25 s.
- The key lives only in the `WHATSAPP_AGENT_API_KEY` environment variable. The dashboard shows whether it is set, never its value.
- No handover or staff replies on the personal channel. The first poll reads from offset 0 but skips messages older than the
  moment the agent was first polled, so old chats aren't answered and nothing between runs is missed.

## Revision, 2026-12-22: Agent API only

The owner has only a WhatsApp Agent Platform key and asked for a WhatsApp-only integration on it, with no
assumed Business API credentials and nothing faked. This supersedes the Business number parts above.

- Removed: the Business Cloud API (webhook, credentials form, connection check, 24-hour window), and a
  short-lived public web support page.
- Kept: one channel, `wa_agent`, fed by long-polling; the reply logic, Agent, Test and Analytics tabs.
- Added, all supported by the manual:
  - Message status: each send's returned id is stored; `statuses[]` receipts (delivered, read) from
    `/updates` move it forward, never back. Inbound messages show read once marked read.
  - Take over and reply manually from the dashboard; the reply goes out through the agent.
  - Handover words and "two not-found answers" pause the AI.
- Limit, by Meta's rules: only the agent's creator can chat with it (sends to anyone else return 403, code 131005).
