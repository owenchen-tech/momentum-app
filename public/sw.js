// Keep Access authoritative on every navigation. Private responses are never
// written to Cache Storage, and writes go straight to the server.
self.addEventListener('fetch', event => {
  if (event.request.mode !== 'navigate') return;
  event.respondWith(fetch(event.request).catch(() => new Response(
    'Momentum is offline. Reconnect and reload to view or save progress.',
    { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' } }
  )));
});
