import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, Box, Brush, Layers3, MousePointer2, RotateCcw } from 'lucide-react';
import { guides, studio } from './content';
import type { mountScene } from './scene';

const colors = [
  { name: 'Koral', value: '#ff6b57' }, { name: 'Biru', value: '#5279ff' },
  { name: 'Lavender', value: '#be9fff' }, { name: 'Gading', value: '#fff1dc' },
];

export function Home() {
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<ReturnType<typeof mountScene> | null>(null);
  const [mode, setMode] = useState<'orbit' | 'draw'>('orbit');
  const [color, setColor] = useState(colors[0].value);
  const [status, setStatus] = useState<'loading' | 'ready' | 'fallback'>('loading');
  const settings = useRef({ mode, color });

  useEffect(() => { settings.current = { mode, color }; }, [mode, color]);
  useEffect(() => {
    let active = true;
    import('./scene').then(({ mountScene }) => {
      if (!active || !host.current) return;
      scene.current = mountScene(host.current, () => settings.current);
      setStatus('ready');
    }).catch(() => { if (active) setStatus('fallback'); });
    return () => { active = false; scene.current?.dispose(); scene.current = null; };
  }, []);

  return <>
    <section className="hero">
      <div className="shell hero-grid">
        <div className="hero-copy">
          <h1>Gambar di<br />ruang 3D<span>.</span></h1>
          <p>Tuangkan ide dalam goresan, bentuk, dan warna. Gurat adalah studio sketsa 3D yang langsung bisa kamu buka di browser.</p>
          <div className="hero-actions">
            <a className="button accent" href={studio}>Mulai menggambar <ArrowUpRight size={19} /></a>
            <a className="quiet" href="/panduan">Baca panduan</a>
          </div>
        </div>
        <div className="playground">
          <div className={'scene-frame ' + (status === 'ready' ? 'is-ready' : '')}>
            <div className="scene-poster" aria-hidden="true"><i /><i /><i /></div>
            <div className={'scene ' + mode} ref={host} tabIndex={status === 'ready' ? 0 : undefined}
              role="group" aria-label="Kanvas demo 3D" aria-describedby="scene-help" />
          </div>
          <div className="scene-tools" aria-label="Alat demo">
            <div className="tool-modes">
              <button type="button" disabled={status !== 'ready'} aria-pressed={mode === 'orbit'} onClick={() => setMode('orbit')}><MousePointer2 size={16} /> Orbit</button>
              <button type="button" disabled={status !== 'ready'} aria-pressed={mode === 'draw'} onClick={() => setMode('draw')}><Brush size={16} /> Gambar</button>
            </div>
            <div className="swatches" aria-label="Warna goresan">
              {colors.map((item) => <button key={item.value} type="button" title={item.name} aria-label={item.name}
                disabled={status !== 'ready'} aria-pressed={item.value === color}
                onClick={() => { setMode('draw'); setColor(item.value); }}>
                <span style={{ backgroundColor: item.value }} />
              </button>)}
            </div>
            <button className="scene-reset" type="button" disabled={status !== 'ready'} title="Reset demo" aria-label="Reset demo"
              onClick={() => scene.current?.reset()}><RotateCcw size={17} /></button>
          </div>
          <p className="scene-help" id="scene-help" aria-live="polite">
            {status === 'loading' ? 'Memuat kanvas 3D…'
              : status === 'fallback' ? 'Pratinjau statis. Demo memerlukan WebGL.'
              : mode === 'orbit' ? 'Seret atau gunakan tombol panah untuk memutar.'
              : 'Seret di kanvas untuk membuat goresan.'}
          </p>
        </div>
      </div>
    </section>
    <section className="shell overview">
      <div className="section-heading">
        <h2>Dari garis pertama ke bentuk 3D.</h2>
        <a className="quiet" href="/panduan">Semua panduan <ArrowUpRight size={16} /></a>
      </div>
      <div className="feature-grid">
        {[{ icon: Box, guide: guides[1] }, { icon: Brush, guide: guides[2] }, { icon: Layers3, guide: guides[3] }].map(({ icon: Icon, guide }) =>
          <a className="feature" key={guide.id} href={'/panduan#' + guide.id}>
            <Icon size={26} />
            <h3>{guide.title}</h3>
            <p>{guide.intro}</p>
            <ArrowUpRight className="feature-arrow" size={19} />
          </a>)}
      </div>
      <div className="community-callout">
        <div><h2>Temukan goresan baru.</h2><p>Jelajahi karya 3D dan preset brush yang dibagikan kreator Gurat.</p></div>
        <a className="button accent" href="/komunitas">Jelajahi komunitas <ArrowUpRight size={18} /></a>
      </div>
    </section>
  </>;
}
