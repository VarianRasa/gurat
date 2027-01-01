import { useState } from 'react';
import { ArrowUpRight } from 'lucide-react';

export function Clip({ orbit }: { orbit: boolean }) {
  return <video controls muted loop playsInline preload="none" width={1280} height={800}
    aria-label={orbit ? 'Rotasi kamera pada tiga bidang kanvas' : 'Menggambar bunga dengan lima goresan'}
    poster={orbit ? '/studio/proyek.webp' : '/studio/mulai.webp'}
    src={orbit ? '/studio/orbit.mp4' : '/studio/draw.mp4'} />;
}

export function StudioFilm() {
  const [orbit, setOrbit] = useState(false);
  return <section className="film" id="film">
    <div className="shell film-layout">
      <div>
        <h2>{orbit ? 'Satu sketsa, tiga bidang.' : 'Lima garis jadi bunga.'}</h2>
        <p>{orbit ? 'Lihat jarak antara bidang depan, tengah, dan belakang saat kamera mengitari sketsa.'
          : 'Ikuti lima goresan Technical Pen yang saling bertumpuk di kanvas Gurat Studio.'}</p>
        <div className="segments">
          <button type="button" aria-pressed={!orbit} onClick={() => setOrbit(false)}>Menggambar</button>
          <button type="button" aria-pressed={orbit} onClick={() => setOrbit(true)}>Rotasi 3D</button>
        </div>
        <a className="quiet" href={orbit ? '/panduan#proyek' : '/panduan#mulai'}>Baca panduan <ArrowUpRight size={16} aria-hidden="true" /></a>
      </div>
      <Clip key={String(orbit)} orbit={orbit} />
    </div>
  </section>;
}
