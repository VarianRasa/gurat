import { useEffect, useState } from 'react';
import { ArrowRight, ArrowUpRight, BookOpen, Box, Brush, Check, Download, Layers3, Search, Users } from 'lucide-react';
import { guides, studio } from './content';
import { Clip } from './StudioFilm';

const guideIcons = [BookOpen, Box, Brush, Layers3, Download, Users];

export function Docs() {
  useEffect(() => {
    const openTopic = () => {
      const topic = guides.find(({ id }) => '#' + id === location.hash);
      if (topic) requestAnimationFrame(() => document.getElementById(topic.id)?.scrollIntoView());
    };
    openTopic();
    window.addEventListener('hashchange', openTopic);
    return () => window.removeEventListener('hashchange', openTopic);
  }, []);
  return <div className="shell docs">
    <aside>
      <h2>Topik panduan</h2>
      <nav aria-label="Topik panduan">{guides.map((guide, i) => {
        const Icon = guideIcons[i];
        return <a href={'#' + guide.id} key={guide.id}><Icon size={17} />{guide.title}</a>;
      })}</nav>
    </aside>
    <div className="docs-body">
      <h1>Panduan Gurat.</h1>
      <p className="lede">Kenali kanvas 3D, buat brush sendiri, dan bawa sketsamu ke proyek berikutnya.</p>
      {guides.map((guide) => <section id={guide.id} key={guide.id}>
        <h2>{guide.title}</h2>
        <p>{guide.intro}</p>
        {guide.id === 'mulai' || guide.id === 'proyek'
          ? <Clip orbit={guide.id === 'proyek'} />
          : <a className="guide-shot" href={'/studio/' + guide.id + '.webp'} target="_blank" rel="noreferrer">
              <img src={'/studio/' + guide.id + '.webp'} alt={'Perbesar tampilan Studio untuk ' + guide.title} width="1280" height="800" loading="lazy" />
            </a>}
        <ol>{guide.steps.map((step) => <li key={step}>{step}</li>)}</ol>
      </section>)}
      <a className="button dark" href={studio}>Praktik di Studio <ArrowUpRight size={17} /></a>
    </div>
  </div>;
}

async function discovery<T>(params: Record<string, string>, signal: AbortSignal): Promise<T> {
  const response = await fetch('/api/discover?' + new URLSearchParams(params), { signal });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error ?? 'Data gagal dimuat.');
  return data as T;
}

interface Creator {
  creator: { displayName: string; username: string };
  tier: { title: string; description: string; priceIdr: number; priceUsdCents: number } | null;
}
const idr = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 });
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

export function Pricing() {
  const initial = new URLSearchParams(location.search).get('kreator') ?? '';
  const [name, setName] = useState(initial);
  const [request, setRequest] = useState({ username: initial });
  const [result, setResult] = useState<Creator | null>(null);
  const [state, setState] = useState(initial ? 'Memuat harga…' : '');
  useEffect(() => {
    if (!request.username) return;
    const controller = new AbortController();
    discovery<Creator>({ kind: 'creator', username: request.username }, controller.signal)
      .then((data) => { if (!controller.signal.aborted) { setResult(data); setState(''); } })
      .catch((error: Error) => { if (!controller.signal.aborted) setState(error.message); });
    return () => controller.abort();
  }, [request]);
  return <div className="shell content-page">
    <div className="page-intro">
      <h1>Harga Gurat.</h1>
      <p className="lede">Mulai menggambar gratis. Dukung kreator pilihanmu dengan Creator Pass 30 hari.</p>
    </div>
    <div className="price-grid">
      <section className="price-card">
        <h2>Gurat Studio</h2><strong className="price-amount">Rp0</strong>
        <p>Buka kanvas dan mulai membuat karya.</p>
        <ul>{['Kanvas sketsa 3D dan brush Studio', 'Simpan proyek lokal dan ekspor file .gurat', 'Jelajahi katalog publik komunitas'].map(item => <li key={item}><Check size={18} />{item}</li>)}</ul>
        <a className="button dark" href={studio}>Buka Studio <ArrowUpRight size={17} /></a>
      </section>
      <section className="price-card pass">
        <h2>Creator Pass</h2><strong className="price-amount">Per kreator</strong>
        <p>Harga untuk 30 hari ditetapkan oleh kreator dalam IDR, USD, atau keduanya.</p>
        <ul>{['Akses karya dan brush khusus pendukung', 'Harga tampil sesuai profil kreator', 'Pembelian dan pengelolaan pass di Studio'].map(item => <li key={item}><Check size={18} />{item}</li>)}</ul>
        <a className="button accent" href="#cek-harga">Cek harga kreator <ArrowRight size={17} /></a>
      </section>
    </div>
    <section className="lookup" id="cek-harga">
      <h2>Cari tarif kreator</h2>
      <form className="search" onSubmit={(event) => {
        event.preventDefault();
        const username = name.trim().replace(/^@/, '');
        if (!username) return;
        setResult(null);
        setState('Memuat harga…');
        setRequest({ username });
      }}>
        <label className="sr-only" htmlFor="creator">Nama pengguna kreator</label>
        <input id="creator" type="search" placeholder="@nama_kreator" value={name} maxLength={65} required pattern="@?[a-zA-Z0-9_\-]+" onChange={(event) => setName(event.target.value)} />
        <button className="button dark"><Search size={17} /> Cari</button>
      </form>
      <div aria-live="polite">
        {state && <p>{state}</p>}
        {result && <div className="creator-result">
          <h3>{result.creator.displayName} <small>@{result.creator.username}</small></h3>
          {result.tier ? <>
            <p><strong>{result.tier.title}</strong> · {[
              result.tier.priceIdr > 0 && idr.format(result.tier.priceIdr),
              result.tier.priceUsdCents > 0 && usd.format(result.tier.priceUsdCents / 100) + ' USD',
            ].filter(Boolean).join(' / ')} untuk 30 hari</p>
            {result.tier.description && <p>{result.tier.description}</p>}
            <a className="quiet" href={studio}>Buka Studio dan cari kreator di Community Hub <ArrowUpRight size={16} /></a>
          </> : <p>Kreator ini belum menawarkan Creator Pass aktif.</p>}
        </div>}
      </div>
    </section>
  </div>;
}

type Kind = 'artworks' | 'brushes';
interface Entry {
  id: string;
  title?: string;
  name?: string;
  description: string;
  accessLevel: 'free' | 'subscribers';
  previewUrl: string | null;
  author: { username: string; displayName: string };
}
interface Catalogue {
  artworks?: Entry[];
  brushes?: Entry[];
  hasMore: boolean;
}

function previewLink(path: string | null) {
  return path && /^\/api\/community\/(artworks|brushes)\/[\w-]+\/preview$/.test(path) ? studio + path : undefined;
}

export function Community() {
  const [kind, setKind] = useState<Kind>('artworks');
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [page, setPage] = useState(0);
  const [retry, setRetry] = useState(0);
  const [loaded, setLoaded] = useState<Catalogue | null>(null);
  const [error, setError] = useState('');
  const entries = loaded?.[kind] ?? [];

  useEffect(() => {
    const controller = new AbortController();
    discovery<Catalogue>({ kind, q: search, filter, offset: String(page * 12) }, controller.signal)
      .then((result) => { if (!controller.signal.aborted) setLoaded(result); })
      .catch((cause: Error) => { if (!controller.signal.aborted) setError(cause.message); });
    return () => controller.abort();
  }, [kind, search, filter, page, retry]);

  function reload() { setLoaded(null); setError(''); }
  const label = kind === 'artworks' ? 'karya' : 'brush';
  return <div className="shell content-page">
    <div className="page-intro community-intro">
      <div><h1>Komunitas Gurat.</h1><p className="lede">Temukan sketsa 3D dan brush yang diterbitkan kreator di Studio.</p></div>
      <a className="button dark" href={studio}>Buka Studio <ArrowUpRight size={17} /></a>
    </div>
    <div className="gallery-controls">
      <div className="segments" aria-label="Jenis koleksi">
        <button aria-pressed={kind === 'artworks'} onClick={() => { if (kind !== 'artworks') { reload(); setPage(0); setKind('artworks'); } }}><Box size={17} /> Karya</button>
        <button aria-pressed={kind === 'brushes'} onClick={() => { if (kind !== 'brushes') { reload(); setPage(0); setKind('brushes'); } }}><Brush size={17} /> Brush</button>
      </div>
      <form className="search" onSubmit={(event) => {
        event.preventDefault(); reload(); setSearch(query.trim()); setPage(0); setRetry(retry + 1);
      }}>
        <label className="sr-only" htmlFor="gallery-search">Cari {label}</label>
        <input id="gallery-search" type="search" placeholder={'Cari ' + label + '…'} value={query} maxLength={100} onChange={(event) => setQuery(event.target.value)} />
        <button className="button dark" aria-label={'Cari ' + label}><Search size={18} /></button>
      </form>
      <label className="filter"><span className="sr-only">Akses</span>
        <select value={filter} onChange={(event) => { reload(); setPage(0); setFilter(event.target.value); }}>
          <option value="all">Semua akses</option><option value="free">Gratis</option><option value="subscribers">Creator Pass</option>
        </select>
      </label>
    </div>
    {error ? <div className="gallery-state" role="alert"><h2>{error}</h2>
      <button className="button dark" onClick={() => { reload(); setRetry(retry + 1); }}>Coba lagi</button>
    </div> : !loaded ? <div className="gallery-state" role="status">Memuat {label}…</div>
      : !entries.length ? <div className="gallery-state" role="status">
        {kind === 'artworks' ? <Box size={34} /> : <Brush size={34} />}
        <h2>{search || filter !== 'all' ? 'Tidak ada hasil.' : 'Belum ada ' + label + ' yang dipublikasikan.'}</h2>
        <p>{search || filter !== 'all' ? 'Ubah kata kunci atau pilih Semua akses.' : 'Buka Community Hub di Studio untuk menerbitkan ' + label + ' pertamamu.'}</p>
      </div> : <ul className="gallery-grid">
        {entries.map((entry) => {
          const title = entry.title ?? entry.name;
          const preview = previewLink(entry.previewUrl);
          return <li key={entry.id} className="entry">
            <div className="entry-image">
              {kind === 'artworks' ? <Box size={35} /> : <Brush size={35} />}
              {preview && <img src={preview} alt="" loading="lazy" onError={(event) => { event.currentTarget.hidden = true; }} />}
            </div>
            <div className="entry-content">
              <small>{entry.accessLevel === 'free' ? 'Gratis' : 'Creator Pass'}</small>
              <h2>{title}</h2>
              {entry.description && <p>{entry.description}</p>}
              <a className="quiet" href={'/harga?kreator=' + encodeURIComponent(entry.author.username)}>
                Harga pass @{entry.author.username} <ArrowUpRight size={15} />
              </a>
            </div>
          </li>;
        })}
      </ul>}
    {loaded && (page > 0 || loaded.hasMore) && <div className="pagination">
      <button className="button dark" disabled={page === 0} onClick={() => { reload(); setPage(page - 1); }}>Sebelumnya</button>
      <span>Halaman {page + 1}</span>
      <button className="button dark" disabled={!loaded.hasMore} onClick={() => { reload(); setPage(page + 1); }}>Berikutnya</button>
    </div>}
  </div>;
}
