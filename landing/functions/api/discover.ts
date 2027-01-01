const studio = 'https://gurat.pages.dev';

export async function onRequestGet({ request }: { request: Request }) {
  const { searchParams } = new URL(request.url);
  const kind = searchParams.get('kind');
  const username = searchParams.get('username') ?? '';
  let upstream: URL;

  if (kind === 'creator' && /^[a-zA-Z0-9_-]{1,64}$/.test(username)) {
    upstream = new URL('/api/creators/' + encodeURIComponent(username), studio);
  } else if (kind === 'artworks' || kind === 'brushes') {
    upstream = new URL('/api/community/' + kind, studio);
    upstream.searchParams.set('limit', '12');
    upstream.searchParams.set('q', (searchParams.get('q') ?? '').slice(0, 100));
    const offset = Math.min(10000, Math.max(0, Number(searchParams.get('offset')) || 0));
    upstream.searchParams.set('offset', String(Math.trunc(offset)));
    const filter = searchParams.get('filter');
    if (filter === 'free' || filter === 'subscribers') upstream.searchParams.set('filter', filter);
  } else {
    return Response.json({ error: 'Permintaan tidak valid.' }, { status: 400 });
  }

  try {
    const result = await fetch(upstream, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(8000),
      redirect: 'error',
    });
    if (result.status === 404 && kind === 'creator') {
      return Response.json({ error: 'Kreator tidak ditemukan.' }, { status: 404 });
    }
    if (result.ok) {
      const data = await result.json();
      return Response.json(data, { headers: { 'Cache-Control': 'no-store' } });
    }
  } catch {
    // The public Studio API can be temporarily unavailable.
  }
  return Response.json({ error: 'Data Studio sedang tidak tersedia.' }, { status: 502 });
}
