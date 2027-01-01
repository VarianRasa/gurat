import { createRoot } from 'react-dom/client';
import { ArrowUpRight } from 'lucide-react';
import { studio } from './content';
import { Home } from './Home';
import { Community, Docs, Pricing } from './Pages';
import './style.css';
import './design.css';

const routes = [
  { href: '/', label: 'Hub', page: Home },
  { href: '/panduan', label: 'Panduan', page: Docs },
  { href: '/harga', label: 'Harga', page: Pricing },
  { href: '/komunitas', label: 'Komunitas', page: Community },
];

const path = location.pathname.replace(/\/+$/, '') || '/';
const route = routes.find(({ href }) => href === path);
const Page = route?.page ?? (() => <section className="shell content-page"><h1>Halaman tidak ditemukan.</h1><p className="lede">Tautan yang kamu buka tidak tersedia di Gurat Hub.</p><p className="not-found-action"><a className="button dark" href="/">Kembali ke Hub</a></p></section>);
if (path !== '/') document.title = (route?.label ?? 'Halaman tidak ditemukan') + ' | Gurat Hub';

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
      <div className="shell footer-row"><Brand /><a className="quiet" href={studio + '/privacy.html'}>Privasi</a></div>
    </footer>
  </>,
);
