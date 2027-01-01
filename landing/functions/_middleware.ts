interface RouteMeta {
  title: string;
  description: string;
  canonicalPath: string;
  noindex?: boolean;
}

const ORIGIN = 'https://gurat-hub.pages.dev';

const ROUTE_META: Record<string, RouteMeta> = {
  '/': {
    title: 'Gurat Hub | 3D Drawing Studio',
    description: 'Kenali Gurat 3D Drawing Studio, coba kanvas 3D interaktif, pelajari fiturnya, dan jelajahi karya serta brush komunitas.',
    canonicalPath: '/',
  },
  '/panduan': {
    title: 'Panduan | Gurat Hub',
    description: 'Panduan lengkap Gurat 3D Studio: kamera, bidang 3D, Smart 3D Snap, brush kustom, gestur stylus, ekspor, dan catatan pembaruan Studio.',
    canonicalPath: '/panduan',
  },
  '/harga': {
    title: 'Harga | Gurat Hub',
    description: 'Mulai menggambar gratis di Gurat Studio (Rp0) atau cek tarif Creator Pass 30 hari per kreator secara langsung.',
    canonicalPath: '/harga',
  },
  '/komunitas': {
    title: 'Komunitas | Gurat Hub',
    description: 'Jelajahi katalog publik karya sketsa 3D dan preset brush buatan kreator di Gurat Studio.',
    canonicalPath: '/komunitas',
  },
};

interface RewriterElement {
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  setInnerContent(content: string): void;
  append(content: string, options?: { html?: boolean }): void;
}

declare class HTMLRewriter {
  on(selector: string, handler: { element?(el: RewriterElement): void }): HTMLRewriter;
  transform(response: Response): Response;
}

export async function onRequest(context: { request: Request; next: () => Promise<Response> }): Promise<Response> {
  const url = new URL(context.request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';

  // Pass API and static file requests straight through without HTML rewriting.
  if (path.startsWith('/api/') || /\.[a-z0-9]+$/i.test(path)) {
    return context.next();
  }

  const response = await context.next();
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.includes('text/html') || typeof HTMLRewriter !== 'function') {
    return response;
  }

  const known = ROUTE_META[path];
  const meta: RouteMeta = known ?? {
    title: 'Halaman tidak ditemukan | Gurat Hub',
    description: 'Halaman yang kamu buka tidak ditemukan di Gurat Hub.',
    canonicalPath: '/',
    noindex: true,
  };
  const canonicalUrl = ORIGIN + meta.canonicalPath;

  const rewritten = new HTMLRewriter()
    .on('title', {
      element(el) {
        el.setInnerContent(meta.title);
      },
    })
    .on('link[rel="canonical"]', {
      element(el) {
        el.setAttribute('href', canonicalUrl);
      },
    })
    .on('meta', {
      element(el) {
        const name = el.getAttribute('name');
        const property = el.getAttribute('property');
        if (name === 'description' || property === 'og:description' || name === 'twitter:description') {
          el.setAttribute('content', meta.description);
        } else if (property === 'og:title' || name === 'twitter:title') {
          el.setAttribute('content', meta.title);
        } else if (property === 'og:url') {
          el.setAttribute('content', canonicalUrl);
        }
      },
    })
    .on('head', {
      element(el) {
        if (meta.noindex) {
          el.append('<meta name="robots" content="noindex, nofollow">', { html: true });
        }
      },
    })
    .transform(response);

  if (meta.noindex) {
    return new Response(rewritten.body, {
      status: 404,
      headers: rewritten.headers,
    });
  }
  return rewritten;
}
