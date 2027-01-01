import { useEffect, useRef, useState } from 'react';
import { Brush, MousePointer2, RotateCcw, Undo2 } from 'lucide-react';
import { studio } from './content';
import { Tour } from './Tour';
import { StudioFilm } from './StudioFilm';
import type { mountScene } from './scene';

function Atelier() {
  const room = useRef<HTMLElement>(null);
  useEffect(() => {
    const element = room.current!;
    const media = matchMedia('(prefers-reduced-motion: reduce)');
    function move(event: PointerEvent) {
      if (media.matches) return;
      element.style.setProperty('--yaw', (event.clientX / innerWidth - .5) * 6 + 'deg');
      element.style.setProperty('--pitch', (.5 - event.clientY / innerHeight) * 4 + 'deg');
    }
    element.addEventListener('pointermove', move);
    return () => element.removeEventListener('pointermove', move);
  }, []);
  return <section className="atelier" ref={room}>
    <img src="/atelier.webp" alt="Maskot Gurat membawa tablet dan pena di studio bercat biru dan kuning" width="1920" height="1080" fetchPriority="high" />
    <div className="wall left-wall">
      <h1>Gurat <span>Studio 3D</span></h1>
      <p>Gambar di ruang tiga dimensi<br />langsung dari browser.</p>
      <a href={studio}>Mulai menggambar</a>
    </div>
    <nav className="wall right-wall" aria-label="Coba Gurat">
      <strong>Coba sendiri</strong>
      <a href="#maskot">Putar maskot</a>
      <a href="#film">Tonton prosesnya</a>
      <a href="#tur">Tur fitur 3D</a>
    </nav>
  </section>;
}

const colors = [
  { name: 'Koral', value: '#ff6b57' }, { name: 'Biru', value: '#5279ff' },
  { name: 'Lavender', value: '#be9fff' }, { name: 'Gading', value: '#fff1dc' },
];

const sizes = [
  { name: 'Tipis', value: 0.032, dot: 7 },
  { name: 'Sedang', value: 0.052, dot: 11 },
  { name: 'Tebal', value: 0.084, dot: 15 },
];

export function Home() {
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<ReturnType<typeof mountScene> | null>(null);
  const [mode, setMode] = useState<'orbit' | 'draw'>('orbit');
  const [color, setColor] = useState(colors[0].value);
  const [size, setSize] = useState(sizes[1].value);
  const [strokeCount, setStrokeCount] = useState(0);
  const [portrait, setPortrait] = useState(true);
  const [status, setStatus] = useState<'loading' | 'ready' | 'fallback'>('loading');
  const settings = useRef({ mode, color, size });

  useEffect(() => { settings.current = { mode, color, size }; }, [mode, color, size]);
  useEffect(() => {
    let active = true;
    import('./scene').then(({ mountScene }) => {
      if (!active || !host.current) return;
      scene.current = mountScene(host.current, () => settings.current, (count) => {
        if (active) setStrokeCount(count);
      });
      setStatus('ready');
    }).catch(() => { if (active) setStatus('fallback'); });
    return () => { active = false; scene.current?.dispose(); scene.current = null; };
  }, []);

  return <>
    <Atelier />
    <section className="hero" id="maskot">
      <div className="shell hero-grid">
        <div className="hero-copy">
          <h2>{portrait ? 'Di balik logo Gurat' : 'Goresan di udara'}</h2>
          <p>{portrait ? 'Potret ini dibuat di Gurat Studio. Putar ke samping untuk melihat jarak antara rambut, wajah, dan pena.' : 'Pilih warna dan ukuran kuas, tarik garis di kanvas, lalu pilih Orbit untuk melihat hasilnya dari sisi lain.'}</p>
          <div className="hero-actions">
            {status === 'ready' && <button type="button" className="button accent" onClick={() => {
              scene.current?.setPortrait(!portrait);
              setPortrait(!portrait);
            }}>{portrait ? 'Coba objek pita' : 'Lihat maskot'}</button>}
            <a className="quiet" href="/panduan#ruang">Panduan kamera</a>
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
              <button type="button" disabled={status !== 'ready'} aria-pressed={mode === 'orbit'} onClick={() => setMode('orbit')}><MousePointer2 size={16} aria-hidden="true" /> Orbit</button>
              <button type="button" disabled={status !== 'ready'} aria-pressed={mode === 'draw'} onClick={() => setMode('draw')}><Brush size={16} aria-hidden="true" /> Gambar</button>
            </div>
            <div className="swatches" role="group" aria-label="Warna goresan">
              {colors.map((item) => <button key={item.value} type="button" title={item.name} aria-label={'Warna ' + item.name}
                disabled={status !== 'ready'} aria-pressed={item.value === color}
                onClick={() => { setMode('draw'); setColor(item.value); }}>
                <span style={{ backgroundColor: item.value }} />
              </button>)}
            </div>
            <div className="brush-sizes" role="group" aria-label="Ukuran goresan">
              {sizes.map((item) => <button key={item.name} type="button" title={'Ukuran ' + item.name} aria-label={'Ukuran ' + item.name}
                disabled={status !== 'ready'} aria-pressed={item.value === size}
                onClick={() => { setMode('draw'); setSize(item.value); }}>
                <span style={{ width: item.dot, height: item.dot }} />
              </button>)}
            </div>
            <div className="tool-actions">
              <button className="scene-action" type="button" disabled={status !== 'ready' || strokeCount === 0} title="Urungkan goresan terakhir" aria-label="Urungkan goresan terakhir"
                onClick={() => scene.current?.undo()}><Undo2 size={17} aria-hidden="true" /></button>
              <button className="scene-action" type="button" disabled={status !== 'ready'} title="Reset demo" aria-label="Reset demo"
                onClick={() => scene.current?.reset()}><RotateCcw size={17} aria-hidden="true" /></button>
            </div>
          </div>
          <p className="scene-help" id="scene-help" aria-live="polite">
            {status === 'loading' ? 'Memuat kanvas 3D…'
              : status === 'fallback' ? 'Pratinjau statis. Demo memerlukan WebGL.'
              : mode === 'orbit' ? 'Seret atau gunakan tombol panah untuk memutar.'
              : strokeCount > 0 ? `${strokeCount} goresan di kanvas. Seret untuk menggambar atau tekan Ctrl+Z untuk mengurungkan.`
              : 'Seret untuk menggambar atau tekan Enter di kanvas untuk memberi titik.'}
          </p>
        </div>
      </div>
    </section>
    <StudioFilm />
    <Tour />
    <section className="studio-finale">
      <h2>Giliranmu menggambar.</h2>
      <a className="button accent" href={studio}>Buka Gurat Studio</a>
    </section>
  </>;
}
