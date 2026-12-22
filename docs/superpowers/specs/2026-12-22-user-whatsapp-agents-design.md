# Private WhatsApp assistant per user — short design

## Intent
Every user can connect their own WhatsApp agent (Meta Agent Platform) by pasting its Agent API Key, then
ask questions about their own documents from WhatsApp. The owner's existing agent keeps working unchanged.

## Key constraint (agreed with the user)
An Agent Platform agent only chats with its creator. So each user's agent is a private assistant for that
user, not a customer channel. Customers messaging a business number would need the Business Cloud API.

## Approaches considered
1. **Per-user keys polled by the existing 30-second schedule** (picked): each key fetches only its own
   agent's messages, so routing is by key and can't mix users. One run polls all agents side by side.
2. One shared agent routing messages to users: impossible, an agent can't talk to other people.
3. A webhook per user: the Agent Platform has no webhooks.

## Rules
- The user pastes a key and clicks Connect Agent. The backend validates it with one zero-wait poll,
  refuses a key already connected to another account or the owner's server key, encrypts it with a
  server-only secret (AGENT_KEY_SECRET) and keeps an HMAC fingerprint for the duplicate check.
- Status: Connected, Disconnected (no key) or Error (last poll failed, with the reason). Update and
  disconnect are available. Only the last 4 characters are ever shown, and only to that user.
- A user's agent searches all of that user's knowledge bases, so new uploads count once indexed.
  Follow-ups use the chat history. No handover: the only person in the chat is the user.
- Conversations are stored under the user's ID; lookups and receipts are scoped to that user.
  The owner's WhatsApp routes are narrowed to the owner's own chats.
- The owner's agent stays on WHATSAPP_AGENT_API_KEY with its full settings.
- Owner dashboard: WhatsApp status per user on Users and on each account; chats inspectable; keys never.

## Left to the builder
Page layout, the setup guide wording, concurrency of the poll run.
