/**
 * Public Nostr relays through which browsers find each other when a game has no server. Other people run them, free for anybody, so
 * they come and go: each room uses all of them at once, and one that two players share is enough. The Vite plugin allows the same ones.
 */
export const RELAYS = [
  'wss://relay.snort.social', 'wss://nostrelay.circum.space', 'wss://nostr.sathoarder.com', 'wss://nostr.hifish.org',
  'wss://nostr.azzamo.net', 'wss://relay.minibolt.info', 'wss://relay.primal.net', 'wss://relay.nostr.net',
];
