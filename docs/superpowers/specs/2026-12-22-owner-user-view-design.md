# Owner view of user accounts — short design

## Intent
The workspace owner wants to inspect any registered user's account — documents, chats, WhatsApp chats,
activity — without signing in as them or touching their credentials. Read-only. Regular users keep strict isolation.

## Decided with the user
- A new owner-only **Users** item in the sidebar (next to Database). Owner-only like WhatsApp/Database/Settings.
- Clicking a user opens their account page with **← Back to Users** and tabs: Overview, Documents, Chats, WhatsApp, Activity.
- The Create account page tells people: "The workspace owner can view your documents and chats."

## Approaches considered
1. **Owner-only read routes that reuse the existing ownership helpers with the inspected user** (picked):
   `/admin/users/{id}/...` loads that user and calls the same scoped queries the user's own pages use,
   so the owner sees exactly what the user sees. GET only, so nothing can be changed.
2. Let the owner pass the existing user routes ("owner can read everything"): fewer routes, but it
   loosens the checks every regular route depends on. Rejected — isolation is the critical requirement.
3. "Sign in as" the user (impersonation): rejected by the user's own requirement.

## Rules
- Every `/admin/users` route requires the owner (403 for others, 401 signed out) and is GET only.
- An unknown user id, or a document/chat that isn't that user's, answers 404.
- Activity comes only from data already recorded: joined, last sign-in, signed-in devices, recent failed
  sign-ins, documents by status, storage, chats, questions asked, answer times. No new tracking.
- WhatsApp: the agent only talks to its creator, so other users' WhatsApp tab explains it is empty.
- PDFs open in the existing viewer with `?user=<id>`, which fetches through the owner routes.

## Left to the builder
Layout details, table columns on small screens, empty states.
