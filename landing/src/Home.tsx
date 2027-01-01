import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUpRight, Brush, MousePointer2, RotateCcw } from 'lucide-react';
import { studio } from './content';
import { Tour } from './Tour';
import { RibbonFieldBackground } from '@designcodeio/threeui/components/RibbonFieldBackground';
import { StudioFilm } from './StudioFilm';
import { lazy, Suspense } from 'react';

const Network = lazy(async () => ({
  default: (await import('@designcodeio/threeui/components/ConstellationField')).ConstellationField,
}));

function FinaleBackground() {
  const host = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting),
      { rootMargin: '240px' });
    if (host.current) observer.observe(host.current);
    return () => observer.disconnect();
  }, []);
  return <div ref={host} className="star-field" aria-hidden="true" inert>
    {visible && <Suspense fallback={null}><Network mode="dark" variant="particle-network" /></Suspense>}
  </div>;
}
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
      <div className="ribbon-sky" aria-hidden="true"><RibbonFieldBackground speed={0.45} pointerAmount={0.75} /></div>
      <div className="shell hero-grid">
        <div className="hero-copy">
          <h1>Sketsa<br />dalam <em>3D.</em></h1>
          <p>Gambar di udara, putar kanvas, lalu lanjutkan dari sisi lain. Coba langsung di browser dengan Gurat Studio.</p>
          <div className="hero-actions">
            <a className="button accent" href={studio}>Mulai menggambar <ArrowUpRight size={19} /></a>
            <a className="quiet" href="#tur">Jelajahi fitur <ArrowDown size={16} /></a>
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
    <StudioFilm />
    <Tour />
    <section className="studio-finale">
      <FinaleBackground />
      <h2>Giliranmu menggambar.</h2>
      <a className="button accent" href={studio}>Buka Gurat Studio <ArrowUpRight size={18} /></a>
    </section>
  </>;
}
