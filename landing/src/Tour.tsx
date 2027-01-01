import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { ArrowDown, ArrowUpRight, Box, Brush, Layers3, ScanLine, Users, Wallet } from 'lucide-react';
import { studio } from './content';
import type { mountTour } from './tourScene';

const chapters = [
  {
    id: 'ruang', label: 'Ruang 3D', object: 'Bidang gambar', color: '#8ca4ff', ink: '#324eb9',
    title: 'Goresan punya kedalaman.',
    description: 'Putar sudut pandang untuk melihat bagaimana sebuah garis menempati ruang. Pilih bidang gambar sebelum menambahkan detail.',
    icon: Box, href: '/panduan#ruang', action: 'Pelajari kanvas 3D',
    details: [
      { title: 'Smart 3D Snap', description: 'Selaraskan goresan dengan bentuk yang sudah ada.' },
      { title: 'Depth Lock', description: 'Pertahankan kedalaman saat membangun bentuk.' },
    ],
  },
  {
    id: 'brush', label: 'Brush', object: 'Studi goresan', color: '#ff987f', ink: '#a33f3c',
    title: 'Bentuk dari sapuan brush.',
    description: 'Bangun volume dari garis tipis hingga sapuan tebal. Ubah karakter brush dan coba hasilnya dari berbagai sudut.',
    icon: Brush, href: '/panduan#brush', action: 'Jelajahi alat brush',
    details: [
      { title: 'Preset brush', description: 'Coba variasi ukuran, warna, dan bentuk goresan.' },
      { title: 'Custom Brush Studio', description: 'Simpan karakter brush sebagai preset sendiri.' },
    ],
  },
  {
    id: 'layer', label: 'Layer', object: 'Susunan layer', color: '#cbbbff', ink: '#6653ae',
    title: 'Susun sketsa per lapisan.',
    description: 'Pisahkan konstruksi, warna, dan detail. Masuk lebih dekat ke tiap layer sebelum melihat semuanya sebagai satu bentuk.',
    icon: Layers3, href: '/panduan#proyek', action: 'Atur layer & proyek',
    details: [
      { title: 'Layer & kanvas', description: 'Kelola studi dan detail dalam satu ruang kerja.' },
      { title: 'Ekspor proyek', description: 'Simpan .gurat atau bawa aset 3D lewat GLB dan OBJ.', href: '/panduan#ekspor' },
    ],
  },
  {
    id: 'komunitas', label: 'Komunitas', object: 'Galeri kreator', color: '#99ebda', ink: '#207363',
    title: 'Temukan sudut pandang baru.',
    description: 'Lihat karya dan brush yang diterbitkan kreator Gurat. Bawa ide itu ke kanvasmu atau bagikan hasil eksplorasimu sendiri.',
    icon: Users, href: '/komunitas', action: 'Buka galeri komunitas',
    details: [
      { title: 'Karya & brush', description: 'Jelajahi katalog publik Studio dengan pencarian dan filter.' },
      { title: 'Kolaborasi langsung', description: 'Undang rekan untuk menggambar bersama di Studio.', href: '/panduan#kolaborasi' },
    ],
  },
  {
    id: 'harga', label: 'Harga', object: 'Studio & Creator Pass', color: '#ffd397', ink: '#896140',
    title: 'Mulai dari kanvas kosong.',
    description: 'Buka Studio gratis dan buat sketsa pertamamu. Kamu juga bisa mendukung kreator yang menawarkan Creator Pass.',
    icon: Wallet, href: '/harga', action: 'Lihat harga',
    details: [
      { title: 'Rp0 · Gurat Studio', description: 'Mulai membuat sketsa dan menyimpan proyek.' },
      { title: 'Creator Pass · 30 hari', description: 'Harga mengikuti tarif masing-masing kreator.' },
    ],
  },
];

export function Tour() {
  const root = useRef<HTMLElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const sections = useRef<(HTMLElement | null)[]>([]);
  const progress = useRef(0);
  const chapter = useRef(0);
  const [active, setActive] = useState(0);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!root.current || !stage.current) return;
    const container = root.current;
    const host = stage.current;
    let currentScene: ReturnType<typeof mountTour> | undefined;
    let running = true;
    let frame = 0;
    let centers: number[] = [];
    const compact = matchMedia('(max-width: 760px)');

    const sample = () => {
      frame = 0;
      if (centers.length < 2) return;
      const target = window.scrollY + window.innerHeight * (compact.matches ? 0.70 : 0.53);
      const next = centers.findIndex((center) => center >= target);
      const last = centers.length - 1;
      if (next === 0) progress.current = Math.max(-0.44, (target - centers[0]) / (centers[1] - centers[0]));
      else if (next < 0) progress.current = last + Math.min(0.44, (target - centers[last]) / (centers[last] - centers[last - 1]));
      else progress.current = next - 1 + (target - centers[next - 1]) / (centers[next] - centers[next - 1]);
      const index = Math.round(progress.current);
      if (index !== chapter.current) {
        chapter.current = index;
        setActive(index);
      }
    };

    const schedule = () => { if (!frame) frame = requestAnimationFrame(sample); };
    const measure = () => {
      centers = sections.current.flatMap((element) => {
        if (!element) return [];
        const rect = element.getBoundingClientRect();
        return rect.top + window.scrollY + rect.height / 2;
      });
      schedule();
    };

    const layout = new ResizeObserver(measure);
    layout.observe(document.body);
    for (const element of sections.current) if (element) layout.observe(element);
    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', measure);
    const hash = window.location.hash.slice(1);
    if (hash === 'tur' || chapters.some(({ id }) => hash === 'tur-' + id)) {
      document.getElementById(hash)?.scrollIntoView({ behavior: 'instant' });
    }
    measure();

    const loading = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      loading.disconnect();
      import('./tourScene').then(({ mountTour }) => {
        if (!running) return;
        currentScene = mountTour(host, () => progress.current, setReady);
      }).catch(() => { if (running) setReady(false); });
    }, { rootMargin: '300px 0px' });
    loading.observe(container);
    return () => {
      running = false;
      loading.disconnect();
      layout.disconnect();
      window.removeEventListener('scroll', schedule);
      window.removeEventListener('resize', measure);
      cancelAnimationFrame(frame);
      currentScene?.dispose();
    };
  }, []);

  const current = chapters[active];
  const FallbackIcon = current.icon;

  return <section id="tur" className="tour" ref={root} aria-labelledby="tour-title">
    <div className="shell tour-heading">
      <h2 id="tour-title">Jelajahi Gurat.</h2>
      <a className="tour-down" href="#tur-ruang">Mulai tur <ArrowDown size={18} aria-hidden="true" /></a>
    </div>
    <div className="shell tour-layout">
      <div className="tour-sticky">
        <div className="tour-display" style={{ '--chapter-accent': current.color } as CSSProperties}>
          <div className="tour-view">
            <div className="tour-reticle" aria-hidden="true"><i /><i /></div>
            <div className="tour-fallback" aria-hidden="true" hidden={ready}><FallbackIcon size={74} strokeWidth={1} /></div>
            <div ref={stage} className="tour-canvas" role={ready ? 'group' : undefined}
              aria-label={ready ? 'Adegan 3D tur. Seret ke samping atau gunakan tombol panah.' : undefined}
              aria-hidden={!ready} tabIndex={ready ? 0 : undefined} />
            <div className="tour-view-heading" aria-hidden="true"><ScanLine size={17} aria-hidden="true" /><span>{current.object}</span></div>
          </div>
          <nav className="tour-nav" aria-label="Bagian tur Gurat">
            {chapters.map((item, i) =>
              <a href={'#tur-' + item.id} key={item.id} aria-current={i === active ? 'step' : undefined}>
                {item.label}
              </a>)}
          </nav>
        </div>
      </div>
      <div className="tour-chapters">
        {chapters.map((item, index) => {
          const Icon = item.icon;
          return <section className="tour-chapter" id={'tur-' + item.id} key={item.id}
            ref={(element) => { sections.current[index] = element; }}
            style={{ '--chapter-accent': item.color, '--chapter-ink': item.ink } as CSSProperties}
            aria-labelledby={'tur-title-' + item.id}>
            <div className="tour-copy">
              <div className="tour-topic"><Icon size={17} aria-hidden="true" />{item.label}</div>
              <h3 id={'tur-title-' + item.id}>{item.title}</h3>
              <p>{item.description}</p>
            </div>
            <div className="tour-cards">
              {item.details.map((detail) => <div className="tour-card-entry" key={detail.title}>
                {'href' in detail ? <a className="tour-card" href={detail.href}>
                  <strong>{detail.title}<ArrowUpRight size={16} aria-hidden="true" /></strong><span>{detail.description}</span>
                </a> : <div className="tour-card"><strong>{detail.title}</strong><span>{detail.description}</span></div>}
              </div>)}
            </div>
            <div className="tour-actions">
              <a className="button tour-button" href={item.href}>{item.action} <ArrowUpRight size={18} aria-hidden="true" /></a>
              {index === chapters.length - 1 && <a className="quiet" href={studio}>Buka Studio</a>}
            </div>
          </section>;
        })}
      </div>
    </div>
  </section>;
}
