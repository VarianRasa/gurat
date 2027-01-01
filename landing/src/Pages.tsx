import { useEffect, useState } from 'react';
import { ArrowRight, ArrowUpRight, BookOpen, Box, Brush, Check, Download, History, Layers3, PenTool, Search, Users } from 'lucide-react';
import { guides, releases, studio } from './content';
import { Clip } from './StudioFilm';

const guideIcons = [BookOpen, Box, Brush, Layers3, Download, Users, PenTool];

export function Docs() {
  const [activeTopic, setActiveTopic] = useState(() => location.hash.slice(1) || guides[0].id);

  useEffect(() => {
    const topicIds = [...guides.map(({ id }) => id), 'rilis'];
    const openTopic = () => {
      const id = location.hash.slice(1);
      if (topicIds.includes(id)) {
        setActiveTopic(id);
        requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView());
      }
    };
    openTopic();
    window.addEventListener('hashchange', openTopic);

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]?.target.id) setActiveTopic(visible[0].target.id);
      },
      { rootMargin: '-12% 0px -65% 0px' },
    );
    for (const id of topicIds) {
      const element = document.getElementById(id);
      if (element) observer.observe(element);
    }

    return () => {
      window.removeEventListener('hashchange', openTopic);
      observer.disconnect();
    };
  }, []);

  return <div className="shell docs">
    <aside>
      <h2>Topik panduan</h2>
      <nav aria-label="Topik panduan">
        {guides.map((guide, i) => {
          const Icon = guideIcons[i] ?? BookOpen;
          return <a href={'#' + guide.id} key={guide.id} aria-current={activeTopic === guide.id ? 'location' : undefined}>
            <Icon size={17} aria-hidden="true" />{guide.title}
          </a>;
        })}
        <a href="#rilis" aria-current={activeTopic === 'rilis' ? 'location' : undefined}>
          <History size={17} aria-hidden="true" />Pembaruan Studio
        </a>
      </nav>
    </aside>
    <div className="docs-body">
      <h1>Panduan Gurat.</h1>
      <p className="lede">Kenali kanvas 3D, atur gestur stylus, buat brush sendiri, dan bawa sketsamu ke proyek berikutnya.</p>
      {guides.map((guide) => <section id={guide.id} key={guide.id}>
        <h2>{guide.title}</h2>
        <p>{guide.intro}</p>
        {guide.id === 'mulai' || guide.id === 'proyek'
          ? <Clip orbit={guide.id === 'proyek'} />
          : guide.shortcuts
            ? <dl className="shortcut-list">
                {guide.shortcuts.map((item) => <div className="shortcut-row" key={item.control}>
                  <dt><kbd>{item.control}</kbd></dt>
                  <dd>{item.action}</dd>
                </div>)}
              </dl>
            : <a className="guide-shot" href={'/studio/' + guide.id + '.webp'} target="_blank" rel="noreferrer" aria-label={'Buka gambar ukuran penuh untuk ' + guide.title}>
                <img src={'/studio/' + guide.id + '.webp'} alt={'Tampilan Gurat Studio untuk ' + guide.title} width="1280" height="800" loading="lazy" />
              </a>}
        <ol>{guide.steps.map((step) => <li key={step}>{step}</li>)}</ol>
      </section>)}
      <section id="rilis" className="releases">
        <h2>Pembaruan Studio</h2>
        <p>Ringkasan perubahan nyata dari catatan rilis Gurat Studio.</p>
        <div className="release-list">
          {releases.map((release) => <article className="release-item" key={release.version}>
            <div className="release-meta">
              <strong className="release-version">v{release.version}</strong>
              <time>{release.releasedAt}</time>
            </div>
            <h3>{release.title}</h3>
            <ul>{release.items.map((item) => <li key={item}>{item}</li>)}</ul>
          </article>)}
        </div>
      </section>
      <a className="button dark" href={studio}>Praktik di Studio <ArrowUpRight size={17} aria-hidden="true" /></a>
    </div>
  </div>;
}

async function discovery<T>(params: Record<string, string>, signal: AbortSignal): Promise<T> {
  const response = await fetch('/api/discover?' + new URLSearchParams(params), {
    signal,
    headers: { Accept: 'application/json' },
  });
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.includes('application/json')) {
    throw new Error('Data Studio sedang tidak tersedia. Coba lagi beberapa saat.');
  }
  let data: { error?: string } & T;
  try {
    data = await response.json();
  } catch {
    throw new Error('Data Studio sedang tidak tersedia. Coba lagi beberapa saat.');
  }
  if (!response.ok) throw new Error(data.error ?? 'Data gagal dimuat.');
  return data;
}

interface Creator {
  creator: { displayName: string; username: string };
  tier: { title: string; description: string; priceIdr: number; priceUsdCents: number } | null;
}
const idr = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 });
const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const validUsername = /^[a-zA-Z0-9_-]{1,64}$/;

function normalizeUsername(raw: string) {
  return raw.trim().replace(/^@+/, '');
}

export function Pricing() {
  const initial = normalizeUsername(new URLSearchParams(location.search).get('kreator') ?? '');
  const [name, setName] = useState(initial);
  const [request, setRequest] = useState({ username: validUsername.test(initial) ? initial : '' });
  const [result, setResult] = useState<Creator | null>(null);
  const [state, setState] = useState(
    !initial ? '' : validUsername.test(initial) ? 'Memuat harga…' : 'Gunakan huruf, angka, garis bawah (_), atau tanda hubung (-) tanpa spasi.',
  );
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
        <ul>{['Kanvas sketsa 3D dan brush Studio', 'Simpan proyek lokal dan ekspor file .gurat', 'Jelajahi katalog publik komunitas'].map(item => <li key={item}><Check size={18} aria-hidden="true" />{item}</li>)}</ul>
        <a className="button dark" href={studio}>Buka Studio <ArrowUpRight size={17} aria-hidden="true" /></a>
      </section>
      <section className="price-card pass">
        <h2>Creator Pass</h2><strong className="price-amount">Per kreator</strong>
        <p>Harga untuk 30 hari ditetapkan oleh kreator dalam IDR, USD, atau keduanya.</p>
        <ul>{['Akses karya dan brush khusus pendukung', 'Harga tampil sesuai profil kreator', 'Pembelian dan pengelolaan pass di Studio'].map(item => <li key={item}><Check size={18} aria-hidden="true" />{item}</li>)}</ul>
        <a className="button accent" href="#cek-harga">Cek harga kreator <ArrowRight size={17} aria-hidden="true" /></a>
      </section>
    </div>
    <section className="lookup" id="cek-harga">
      <h2>Cari tarif kreator</h2>
      <form className="lookup-form" noValidate onSubmit={(event) => {
        event.preventDefault();
        const username = normalizeUsername(name);
        if (!username) {
          setResult(null);
          setState('Masukkan nama pengguna kreator terlebih dahulu.');
          return;
        }
        if (!validUsername.test(username)) {
          setResult(null);
          setState('Gunakan huruf, angka, garis bawah (_), atau tanda hubung (-) tanpa spasi.');
          return;
        }
        const nextUrl = new URL(location.href);
        nextUrl.searchParams.set('kreator', username);
        history.replaceState(null, '', nextUrl);
        setResult(null);
        setState('Memuat harga…');
        setRequest({ username });
      }}>
        <label className="field-label" htmlFor="creator">Nama pengguna kreator</label>
        <div className="search">
          <input id="creator" type="search" placeholder="contoh: nama_kreator" value={name} maxLength={65} onChange={(event) => setName(event.target.value)} />
          <button type="submit" className="button dark"><Search size={17} aria-hidden="true" /> Cari</button>
        </div>
      </form>
      <div className="lookup-status" aria-live="polite">
        {state && <p>{state}</p>}
        {result && <div className="creator-result">
          <h3>{result.creator.displayName} <small>@{result.creator.username}</small></h3>
          {result.tier ? <>
            <p><strong>{result.tier.title}</strong> · {[
              result.tier.priceIdr > 0 && idr.format(result.tier.priceIdr),
              result.tier.priceUsdCents > 0 && usd.format(result.tier.priceUsdCents / 100) + ' USD',
            ].filter(Boolean).join(' / ')} untuk 30 hari</p>
            {result.tier.description && <p>{result.tier.description}</p>}
            <a className="quiet" href={studio}>Buka Studio dan cari kreator di Community Hub <ArrowUpRight size={16} aria-hidden="true" /></a>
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
      <a className="button dark" href={studio}>Buka Studio <ArrowUpRight size={17} aria-hidden="true" /></a>
    </div>
    <div className="gallery-controls">
      <div className="segments" role="group" aria-label="Jenis koleksi">
        <button type="button" aria-pressed={kind === 'artworks'} onClick={() => { if (kind !== 'artworks') { reload(); setPage(0); setKind('artworks'); } }}><Box size={17} aria-hidden="true" /> Karya</button>
        <button type="button" aria-pressed={kind === 'brushes'} onClick={() => { if (kind !== 'brushes') { reload(); setPage(0); setKind('brushes'); } }}><Brush size={17} aria-hidden="true" /> Brush</button>
      </div>
      <form className="control-field" onSubmit={(event) => {
        event.preventDefault(); reload(); setSearch(query.trim()); setPage(0); setRetry(retry + 1);
      }}>
        <label className="field-label" htmlFor="gallery-search">Cari {label}</label>
        <div className="search">
          <input id="gallery-search" type="search" placeholder={'Kata kunci ' + label + '…'} value={query} maxLength={100} onChange={(event) => setQuery(event.target.value)} />
          <button type="submit" className="button dark" aria-label={'Cari ' + label}><Search size={18} aria-hidden="true" /></button>
        </div>
      </form>
      <div className="control-field filter">
        <label className="field-label" htmlFor="gallery-filter">Akses</label>
        <select id="gallery-filter" value={filter} onChange={(event) => { reload(); setPage(0); setFilter(event.target.value); }}>
          <option value="all">Semua akses</option><option value="free">Gratis</option><option value="subscribers">Creator Pass</option>
        </select>
      </div>
    </div>
    {error ? <div className="gallery-state" role="alert"><h2>{error}</h2>
      <p>Pastikan koneksi aktif lalu coba muat ulang katalog dari Studio.</p>
      <button type="button" className="button dark" onClick={() => { reload(); setRetry(retry + 1); }}>Coba lagi</button>
    </div> : !loaded ? <div className="gallery-state" role="status">Memuat {label}…</div>
      : !entries.length ? <div className="gallery-state" role="status">
        {kind === 'artworks' ? <Box size={34} aria-hidden="true" /> : <Brush size={34} aria-hidden="true" />}
        <h2>{search || filter !== 'all' ? 'Tidak ada hasil.' : 'Belum ada ' + label + ' yang dipublikasikan.'}</h2>
        <p>{search || filter !== 'all' ? 'Ubah kata kunci atau pilih Semua akses.' : 'Buka Community Hub di Studio untuk menerbitkan ' + label + ' pertamamu.'}</p>
      </div> : <ul className="gallery-grid">
        {entries.map((entry) => {
          const title = entry.title ?? entry.name;
          const preview = previewLink(entry.previewUrl);
          return <li key={entry.id} className="entry">
            <div className="entry-image">
              {kind === 'artworks' ? <Box size={35} aria-hidden="true" /> : <Brush size={35} aria-hidden="true" />}
              {preview && <img src={preview} alt="" width="680" height="400" loading="lazy" onError={(event) => { event.currentTarget.hidden = true; }} />}
            </div>
            <div className="entry-content">
              <div className="entry-meta">
                <small>{entry.accessLevel === 'free' ? 'Gratis' : 'Creator Pass'}</small>
                <span className="entry-author">{entry.author.displayName}</span>
              </div>
              <h2>{title}</h2>
              {entry.description && <p>{entry.description}</p>}
              <div className="entry-links">
                <a className="quiet" href={'/harga?kreator=' + encodeURIComponent(entry.author.username)}>
                  Tarif @{entry.author.username} <ArrowUpRight size={15} aria-hidden="true" />
                </a>
                <a className="quiet" href={studio}>
                  Buka Studio <ArrowUpRight size={15} aria-hidden="true" />
                </a>
              </div>
            </div>
          </li>;
        })}
      </ul>}
    {loaded && (page > 0 || loaded.hasMore) && <div className="pagination">
      <button type="button" className="button dark" disabled={page === 0} onClick={() => { reload(); setPage(page - 1); }}>Sebelumnya</button>
      <span>Halaman {page + 1}</span>
      <button type="button" className="button dark" disabled={!loaded.hasMore} onClick={() => { reload(); setPage(page + 1); }}>Berikutnya</button>
    </div>}
  </div>;
}
