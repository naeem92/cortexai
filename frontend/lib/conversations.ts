"use client";

import { useEffect, useSyncExternalStore } from "react";
import { api, auth, parseUser, USER_EVENT, type Conversation } from "@/lib/api";

// The signed-in user's saved web chats, newest first: one list shared by the sidebar's Recents and the chat page.
let list: Conversation[] | null = null; // null until loaded
let owner: string | null = null; // the account the list belongs to
let request = 0;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((fn) => fn());

/** Loads the list again, e.g. after a chat was started, answered or deleted. */
export function refreshConversations(): Promise<void> {
  const mine = ++request; // a slower, older response never overwrites a newer one
  return api
    .conversations()
    .then((c) => {
      if (mine === request) list = c;
    })
    .catch(() => {
      if (mine === request && list === null) list = [];
    })
    .finally(emit);
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

const signedIn = () => parseUser(auth.userCookie())?.id ?? null;

if (typeof window !== "undefined") {
  owner = signedIn();
  // Another account signed in: never show the previous account's list, even briefly.
  window.addEventListener(USER_EVENT, () => {
    const now = signedIn();
    if (now === owner) return; // the same account saved again (e.g. a new name)
    owner = now;
    request++; // drop any answer still coming for the previous account
    list = null;
    emit();
    if (now) refreshConversations();
  });
}

/** The chats, or null while loading. Loads them the first time any component asks. */
export function useConversations(): Conversation[] | null {
  const value = useSyncExternalStore(
    subscribe,
    () => list,
    () => null,
  );
  useEffect(() => {
    if (list === null) refreshConversations();
  }, []);
  return value;
}
