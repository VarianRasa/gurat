import { createRoot } from 'react-dom/client';
import { ArrowUpRight } from 'lucide-react';
import { studio } from './content';
import { Home } from './Home';
import { Community, Docs, Pricing } from './Pages';
import './style.css';
import './design.css';

const routes = [
  {
    href: '/',
    label: 'Hub',
    title: 'Gurat Hub | 3D Drawing Studio',
    description: 'Kenali Gurat 3D Drawing Studio, coba kanvas 3D interaktif, pelajari fiturnya, dan jelajahi karya serta brush komunitas.',
    page: Home,
  },
  {
    href: '/panduan',
    label: 'Panduan',
    title: 'Panduan | Gurat Hub',
    description: 'Panduan lengkap Gurat 3D Studio: kamera, bidang 3D, Smart 3D Snap, brush kustom, gestur stylus, ekspor, dan catatan pembaruan Studio.',
    page: Docs,
  },
  {
    href: '/harga',
    label: 'Harga',
    title: 'Harga | Gurat Hub',
    description: 'Mulai menggambar gratis di Gurat Studio (Rp0) atau cek tarif Creator Pass 30 hari per kreator secara langsung.',
    page: Pricing,
  },
  {
    href: '/komunitas',
    label: 'Komunitas',
    title: 'Komunitas | Gurat Hub',
    description: 'Jelajahi katalog publik karya sketsa 3D dan preset brush buatan kreator di Gurat Studio.',
    page: Community,
  },
];

const path = location.pathname.replace(/\/+$/, '') || '/';
const route = routes.find(({ href }) => href === path);
const Page = route?.page ?? (() => <section className="shell content-page"><h1>Halaman tidak ditemukan.</h1><p className="lede">Tautan yang kamu buka tidak tersedia di Gurat Hub.</p><p className="not-found-action"><a className="button dark" href="/">Kembali ke Hub</a></p></section>);
document.title = route?.title ?? 'Halaman tidak ditemukan | Gurat Hub';
const descEl = document.querySelector('meta[name="description"]');
if (descEl && route) descEl.setAttribute('content', route.description);
const canonEl = document.querySelector('link[rel="canonical"]');
if (canonEl && route) canonEl.setAttribute('href', 'https://gurat-hub.pages.dev' + route.href);

function Brand() {
  return <a className="brand" href="/" aria-label="Gurat Hub">
    <img src="/logo-blue-128.png" alt="" width="34" height="34" />
    <span>Gurat<span className="brand-hub"> Hub</span></span>
  </a>;
}

function Navigation() {
  return <nav aria-label="Navigasi utama" className="nav">
    {routes.map(({ href, label }) => <a key={href} href={href} aria-current={href === path ? 'page' : undefined}>{label}</a>)}
  </nav>;
}

createRoot(document.getElementById('root')!).render(
  <>
    <a className="skip" href="#konten">Lewati ke konten</a>
    <header className={path === '/' ? 'dark-header' : ''}>
      <div className="shell header-row"><Brand /><Navigation />
        <a className="header-studio" href={studio}>Buka Studio <ArrowUpRight size={16} aria-hidden="true" /></a>
      </div>
    </header>
    <main id="konten"><Page /></main>
    <footer>
      <div className="shell footer-row">
        <Brand />
        <div className="footer-links">
          <a className="quiet" href={studio + '/privacy.html'}>Privasi</a>
          <a className="quiet" href={studio + '/terms.html'}>Ketentuan</a>
          <a className="quiet" href="mailto:m.varianwarrick04@gmail.com">Kontak</a>
        </div>
      </div>
    </footer>
  </>,
);
