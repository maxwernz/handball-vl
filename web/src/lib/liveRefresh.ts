import type { QueryClient } from '@tanstack/react-query';

const liveKeys = new Set(['games', 'game', 'league', 'team', 'ticker', 'conference']);

export function refreshLive(client: QueryClient) {
  // League requests are nested inside the view queries and have their own freshness window.
  void client.invalidateQueries({ queryKey: ['h4a'], refetchType: 'none' });
  return client.refetchQueries({
    type: 'active',
    predicate: ({ queryKey }) => liveKeys.has(String(queryKey[0])),
  }, { cancelRefetch: false });
}

export function listenForResume(resume: () => void) {
  const visible = () => {
    if (!document.hidden) resume();
  };
  const restore = (event: PageTransitionEvent) => {
    if (event.persisted) visible();
  };
  window.addEventListener('pageshow', restore);
  window.addEventListener('online', visible);
  document.addEventListener('visibilitychange', visible);
  return () => {
    window.removeEventListener('pageshow', restore);
    window.removeEventListener('online', visible);
    document.removeEventListener('visibilitychange', visible);
  };
}
