import { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { exportPages, type ComicFormat } from '../../engine/comic/ComicExport';
import { createZipArchive } from '../../storage/ZipArchive';
import type { GuratEngine } from '../../engine/core/GuratEngine';
import {
  capturePanel,
  comicStore,
  newBook,
  renderPanel,
  splitPanel,
  type ComicDocument,
  type Item,
  type ComicPanel,
  type Decoration,
} from '../../engine/comic/ComicDocument';
import './ComicStudio.css';
import { PanelSession, panelScene } from '../../engine/comic/PanelSession';
import { PanelTools } from './PanelTools';

function Artwork({ item }: { item: Item }) {
  const { width: w, height: h } = item;
  if (item.kind === 'Panel') {
    const points = item.polygon.map(([x, y]) => [x * w, y * h].join(',')).join(' ');
    return (
      <>
        <clipPath id={'clip' + item.id}>
          <polygon points={points} />
        </clipPath>
        <image
          width={w}
          height={h}
          href={item.image}
          preserveAspectRatio="xMidYMid slice"
          clipPath={'url(#clip' + item.id + ')'}
        />
        <polygon points={points} fill="transparent" stroke="black" strokeWidth=".6" />
      </>
    );
  }
  if (item.kind === 'Image') return <image width={w} height={h} href={item.text} />;
  if (item.kind === 'Tone') return <rect width={w} height={h} fill="url(#comicTone)" />;
  if (item.kind === 'Speed lines')
    return (
      <g transform={'scale(' + w + ' ' + h + ') translate(.5 .5)'}>
        {Array.from({ length: 72 }, (_, i) => (
          <path
            key={i}
            transform={'rotate(' + i * 5 + ')'}
            d={'M-.005 .5 L0 ' + (0.2 + (i % 7) * 0.019) + ' L.005 .5 Z'}
          />
        ))}
      </g>
    );
  const lines = item.text.split('\n');
  return (
    <>
      {item.kind === 'Balloon' && (
        <path
          fill="white"
          stroke="black"
          strokeWidth=".45"
          d={`M${w * 0.58} ${h * 0.994} A${w * 0.5} ${h * 0.5} 0 1 1 ${w * 0.72} ${h * 0.949} L${w * 0.86} ${h * 1.23} Z`}
        />
      )}
      {lines.map((line, i) => {
        const d = (i - (lines.length - 1) / 2) * item.size * 1.15;
        return (
          <text
            key={i}
            x={w / 2 - (item.vertical ? d : 0)}
            y={h / 2 + (item.vertical ? 0 : d)}
            writingMode={item.vertical ? 'vertical-rl' : 'horizontal-tb'}
            textAnchor="middle"
            dominantBaseline="central"
            fontSize={item.size}
            fontWeight={item.kind === 'SFX' ? 900 : 500}
            fontStyle={item.kind === 'SFX' ? 'italic' : 'normal'}
          >
            {line}
          </text>
        );
      })}
    </>
  );
}

const positions = new Map<string, { index: number; zoom: number }>();
export function ComicStudio({ engine, onClose }: { engine: GuratEngine; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [snapshot] = useState(() => engine.getSnapshot());
  const id = snapshot.projectId;
  const [view] = useState(() =>
    capturePanel(
      engine.serializeProject().camera,
      snapshot.animation.currentFrame,
      snapshot.cameraProjection,
    ),
  );
  const [index, setIndex] = useState(positions.get(id)?.index ?? 0);
  const [zoom, setZoom] = useState(positions.get(id)?.zoom ?? 100);
  const [book, setBook] = useState(newBook);
  const [selected, select] = useState('');
  const [error, report] = useState('');
  const [status, statusTo] = useState('Opening pages');
  const [source, setSource] = useState('');
  const [loadingImage, setLoadingImage] = useState(false);
  const [format, setFormat] = useState<ComicFormat>('pdf');
  const [webWidth, setWebWidth] = useState(800);
  const [stripHeight, setStripHeight] = useState(1280);
  const [publishing, setPublishing] = useState(false);
  const undo = useRef<ComicDocument[]>([]);
  const saves = useRef(Promise.resolve());
  const page = book.pages[index] ?? book.pages[0];
  const active = page.items.find((item) => item.id === selected);
  const host = useRef<HTMLDivElement>(null);
  const renderer = useRef<PanelSession | null>(null);
  const [editing, setEditing] = useState<{ independent: boolean; finish: () => ComicPanel } | null>(
    null,
  );
  useEffect(() => {
    renderer.current?.editor.setPanelPreviewIdle(!editing);
  }, [editing]);
  function session() {
    return (renderer.current ??= new PanelSession(host.current!));
  }
  function paint(panel: ComicPanel, freeze = false): ComicPanel {
    if (!panel.source || panel.frozen)
      return renderPanel(engine, panel, view, snapshot.animation.frameCount, freeze);
    try {
      const stage = session();
      stage.load(panelScene(engine.serializeProject(), panel.source), panel);
      return stage.preview(panel, freeze);
    } catch {
      return { ...panel, missing: true };
    }
  }
  function editPose(panel: ComicPanel, independent: boolean) {
    if (engine.getSnapshot().readOnlyViewerMode) return;
    try {
      report('');
      const finish = session().start(
        engine.serializeProject(),
        panel,
        independent ? 'independent' : 'linked',
      );
      setEditing({ independent, finish });
    } catch {
      report('Could not open this panel. Check its frame and source.');
    }
  }
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    engine.pauseAnimation();
    engine.pauseBookmarks();
    let closed = false;
    const embedded = engine.serializeProject().comic;
    (embedded ? Promise.resolve(embedded) : comicStore(id))
      .then((data) => {
        if (closed) return;
        setIndex((n) => Math.min(n, data.pages.length - 1));
        setBook(data);
        statusTo('On this device');
      })
      .catch(() => {
        if (!closed) report('Could not open local comic pages.');
      });
    return () => {
      closed = true;
      renderer.current?.dispose();
      renderer.current = null;
      el.close();
    };
  }, [engine, id]);
  useEffect(() => {
    positions.set(id, { index, zoom });
  }, [id, index, zoom]);
  const loaded = status !== 'Opening pages';
  useEffect(() => {
    if (!loaded) return;
    const frame = requestAnimationFrame(() => {
      try {
        const items = page.items.map((item) => (item.kind === 'Panel' ? paint(item) : item));
        setBook((current) => ({
          ...current,
          pages: current.pages.map((p, i) => (i === index && p === page ? { ...p, items } : p)),
        }));
      } catch {
        report('Could not refresh the live panels. The previous images are still available.');
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [index, loaded]);
  const locked = !loaded || snapshot.readOnlyViewerMode || loadingImage || publishing;
  async function publish() {
    setPublishing(true);
    report('');
    try {
      await document.fonts.ready;
      const pages = await exportPages(book, {
        format,
        webWidth,
        stripHeight,
        svg: (page, w, h, b) => {
          const items = page.items.map((item) =>
            item.kind === 'Panel' && !item.frozen ? paint(item, true) : item,
          );
          if (items.some((item) => item.kind === 'Panel' && (item.missing || !item.image)))
            throw Error('A panel is missing its source. Restore the frame or freeze the preview.');
          const container = document.createElement('div');
          const root = createRoot(container);
          try {
            flushSync(() =>
              root.render(
                <svg
                  width={w}
                  height={h}
                  viewBox={[-b, -b, book.width + 2 * b, book.height + 2 * b].join(' ')}
                  fontFamily="sans-serif"
                >
                  <defs>
                    <pattern id="comicTone" patternUnits="userSpaceOnUse" width="1.3" height="1.3">
                      <circle cx=".65" cy=".65" r=".3" />
                    </pattern>
                  </defs>
                  {items.map((item) => (
                    <g key={item.id} transform={'translate(' + item.x + ' ' + item.y + ')'}>
                      <Artwork item={item} />
                    </g>
                  ))}
                </svg>,
              ),
            );
            return new XMLSerializer().serializeToString(container.firstElementChild!);
          } finally {
            root.unmount();
          }
        },
      });
      const extension = format === 'webtoon' ? 'png' : format;
      let file = pages[0];
      if (pages.length > 1) {
        const entries = [];
        for (const [i, blob] of pages.entries())
          entries.push({
            name: String(i + 1).padStart(4, '0') + '.' + extension,
            data: new Uint8Array(await blob.arrayBuffer()),
          });
        file = new Blob([createZipArchive(entries).slice()], { type: 'application/zip' });
      }
      const link = document.createElement('a');
      link.download = snapshot.projectName + '.' + (pages.length > 1 ? 'zip' : extension);
      link.href = URL.createObjectURL(file);
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
    } catch (err) {
      report(err instanceof Error ? err.message : 'Could not export pages.');
    } finally {
      setPublishing(false);
    }
  }
  function commit(next: ComicDocument, remember = true) {
    if (locked || engine.getSnapshot().readOnlyViewerMode) return;
    if (remember) undo.current = [...undo.current.slice(-19), book];
    engine.setComicDocument(next);
    setBook(next);
    statusTo('Saving');
    report('');
    const save = saves.current.then(async () => {
      try {
        await comicStore(id, next);
        if (saves.current === save) statusTo('Saved on this device');
      } catch {
        if (saves.current === save) {
          statusTo('Unsaved');
          report('Local storage failed. Free space and save again before closing.');
        }
      }
    });
    saves.current = save;
  }
  function replace(items: Item[]) {
    commit({ ...book, pages: book.pages.map((p, i) => (i === index ? { ...p, items } : p)) });
  }
  function update(item: Item) {
    replace(page.items.map((v) => (v.id === item.id ? item : v)));
  }
  function add(kind: Item['kind'], text = '') {
    const x = book.margin,
      width = Math.max(5, book.width - 2 * x);
    const y = x + page.items.length * 4;
    if (kind === 'Panel') {
      const bookmark = snapshot.bookmarks.find((b) => b.id === source);
      const panel = capturePanel(
        bookmark?.camera ?? view.camera,
        view.frame,
        bookmark?.projection ?? view.projection,
      );
      const height = Math.max(5, (book.height - 2 * x - 6) / 3);
      const count = page.items.filter((item) => item.kind === 'Panel').length;
      try {
        const item = paint({ ...panel, x, width, height, y: x + (count % 3) * (height + 3) });
        replace([...page.items, item]);
        select(item.id);
      } catch {
        report('Could not capture this view. Try a smaller viewport.');
      }
    } else {
      const item: Decoration = {
        kind,
        text,
        vertical: false,
        size: kind === 'SFX' ? 10 : 4,
        x,
        y,
        width: Math.min(width, 48),
        height: 28,
        id: crypto.randomUUID(),
      };
      replace([...page.items, item]);
      select(item.id);
    }
  }
  function openView(item: ComicPanel) {
    if (item.missing) return;
    if (item.source) {
      editPose(item, item.source.kind === 'independent');
      return;
    }
    engine.setCurrentFrame(item.frame);
    engine.followRemoteCamera(item.camera, item.projection);
    onClose();
  }
  function refresh(panel: ComicPanel, freeze = false) {
    try {
      update(paint({ ...panel, frozen: false }, freeze));
    } catch {
      report('Panel rendering failed. The image was kept.');
    }
  }
  function field(label: string, n: number, change: (n: number) => void, min = 0, max = 2000) {
    return (
      <label key={label}>
        {label}
        <input
          key={n}
          type="number"
          defaultValue={n}
          min={min}
          max={max}
          onBlur={(e) => {
            const v = e.target.valueAsNumber;
            if (e.target.validity.valid && Number.isFinite(v) && v !== n) change(v);
            else e.target.value = String(n);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
          }}
        />
      </label>
    );
  }
  return (
    <dialog
      ref={dialog}
      className="comic-studio"
      aria-label="Comic Studio"
      onCancel={(e) => {
        e.preventDefault();
        if (editing) setEditing(null);
        else onClose();
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      <div className="panel-stage" hidden={!editing}>
        <div className="panel-host" ref={host} />
        {editing && renderer.current && (
          <>
            <PanelTools
              engine={renderer.current.editor}
              independent={editing.independent}
              cancel={() => setEditing(null)}
              apply={() => {
                try {
                  if (engine.getSnapshot().readOnlyViewerMode) throw Error('Read only');
                  update(editing.finish());
                  setEditing(null);
                } catch {
                  report('Could not save these changes. Try a smaller panel or check edit access.');
                }
              }}
            />
            {error && <p role="alert">{error}</p>}
          </>
        )}
      </div>
      <header inert={!!editing}>
        <strong>Comic</strong>
        <span role="status">{status}</span>
        {status === 'Unsaved' && <button onClick={() => commit(book, false)}>Save again</button>}
        <button
          disabled={locked || !undo.current.length}
          onClick={() => {
            const previous = undo.current.pop()!;
            setIndex(Math.min(index, previous.pages.length - 1));
            commit(previous, false);
          }}
        >
          Undo
        </button>
        <button onClick={onClose}>Back to drawing</button>
      </header>
      <article inert={!!editing}>
        <figure>
          <svg
            aria-label="Comic page"
            viewBox={[
              -book.bleed,
              -book.bleed,
              book.width + 2 * book.bleed,
              book.height + 2 * book.bleed,
            ].join(' ')}
            style={{ width: zoom + '%', maxWidth: zoom * 0.65 + 'vh' }}
            onClick={() => select('')}
          >
            <defs>
              <pattern id="comicTone" patternUnits="userSpaceOnUse" width="1.3" height="1.3">
                <circle cx=".65" cy=".65" r=".3" />
              </pattern>
            </defs>
            <rect
              fill="none"
              stroke="#aaa"
              strokeWidth=".2"
              width={book.width}
              height={book.height}
            />
            <rect
              fill="none"
              stroke="#999"
              strokeDasharray="2 2"
              strokeWidth=".2"
              x={book.margin}
              y={book.margin}
              width={Math.max(0, book.width - 2 * book.margin)}
              height={Math.max(0, book.height - 2 * book.margin)}
            />
            {page.items.map((item) => (
              <g
                key={item.id}
                transform={'translate(' + item.x + ' ' + item.y + ')'}
                style={{ cursor: 'pointer' }}
                onClick={(e) => {
                  e.stopPropagation();
                  select(item.id);
                }}
                onDoubleClick={() => {
                  if (item.kind === 'Panel') openView(item);
                }}
              >
                <Artwork item={item} />
                {selected === item.id && (
                  <rect
                    fill="none"
                    pointerEvents="none"
                    stroke="#1d4ed8"
                    strokeWidth=".5"
                    width={item.width}
                    height={item.height}
                  />
                )}
              </g>
            ))}
          </svg>
        </figure>
        <aside>
          {error && <p role="alert">{error}</p>}
          {loadingImage && <p>Opening image</p>}
          <section>
            <label>
              Page
              <select
                disabled={loadingImage}
                value={index}
                onChange={(e) => {
                  setIndex(+e.target.value);
                  select('');
                }}
              >
                {book.pages.map((p, i) => (
                  <option key={i} value={i}>
                    Ch. {p.chapter} / {i + 1}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Zoom
              <select value={zoom} onChange={(e) => setZoom(+e.target.value)}>
                {[75, 100, 150, 200].map((z) => (
                  <option key={z} value={z}>
                    {z}%
                  </option>
                ))}
              </select>
            </label>
          </section>
          <fieldset disabled={locked}>
            <details>
              <summary>Export pages</summary>
              <section>
                <select
                  aria-label="Page format"
                  value={format}
                  onChange={(e) => setFormat(e.target.value as ComicFormat)}
                >
                  <option value="pdf">PDF</option>
                  <option value="png">PNG</option>
                  <option value="jpeg">JPEG</option>
                  <option value="webtoon">Webtoon PNG</option>
                </select>
                {format === 'webtoon' && (
                  <>
                    {field('Width (px)', webWidth, (v) => setWebWidth(Math.round(v)), 320, 4096)}
                    {field(
                      'Strip height (px)',
                      stripHeight,
                      (v) => setStripHeight(Math.round(v)),
                      128,
                      8192,
                    )}
                  </>
                )}
                <button onClick={publish}>{publishing ? 'Exporting…' : 'Download pages'}</button>
              </section>
            </details>
            <details>
              <summary>Paper and chapters</summary>
              <section>
                {(['width', 'height', 'margin', 'bleed', 'dpi'] as const).map((k) =>
                  field(
                    k === 'dpi' ? 'DPI' : k + ' (mm)',
                    book[k],
                    (v) => commit({ ...book, [k]: v }),
                    k === 'dpi' ? 72 : k === 'width' || k === 'height' ? 40 : 0,
                    k === 'margin' ? 19 : 2000,
                  ),
                )}
                <label>
                  Reading order
                  <select
                    value={book.rtl ? 'rtl' : 'ltr'}
                    onChange={(e) => commit({ ...book, rtl: e.target.value === 'rtl' })}
                  >
                    <option value="rtl">Right to left</option>
                    <option value="ltr">Left to right</option>
                  </select>
                </label>
              </section>
              <section>
                {['Page', 'Chapter'].map((label, i) => (
                  <button
                    key={label}
                    onClick={() => {
                      commit({
                        ...book,
                        pages: [
                          ...book.pages,
                          { chapter: book.pages.at(-1)!.chapter + i, items: [] },
                        ],
                      });
                      setIndex(book.pages.length);
                      select('');
                    }}
                  >
                    Add {label}
                  </button>
                ))}
              </section>
            </details>
            {!page.items.length && <p>Choose a view for the first panel.</p>}
            <section>
              <label>
                Camera
                <select value={source} onChange={(e) => setSource(e.target.value)}>
                  <option value="">Current view</option>
                  {snapshot.bookmarks.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </label>
              <button onClick={() => add('Panel')}>Add panel</button>
            </section>
            <section>
              {(['Text', 'Balloon', 'SFX', 'Tone', 'Speed lines'] as const).map((kind) => (
                <button key={kind} onClick={() => add(kind)}>
                  {kind}
                </button>
              ))}
              <label>
                Image frame
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    e.target.value = '';
                    if (
                      !['image/png', 'image/jpeg', 'image/webp'].includes(file.type) ||
                      file.size > 16 * 1024 * 1024
                    ) {
                      report('Choose a PNG, JPEG or WebP image up to 16 MB.');
                      return;
                    }
                    setLoadingImage(true);
                    const reader = new FileReader();
                    reader.onload = () => {
                      const image = new Image();
                      image.src = String(reader.result);
                      image
                        .decode()
                        .then(() => add('Image', image.src))
                        .catch(() => report('Could not decode this image.'))
                        .finally(() => setLoadingImage(false));
                    };
                    reader.onerror = () => {
                      setLoadingImage(false);
                      report('Could not open image.');
                    };
                    reader.readAsDataURL(file);
                  }}
                />
              </label>
            </section>
            <label>
              Page objects
              <select value={selected} onChange={(e) => select(e.target.value)}>
                <option value="">Select an object</option>
                {page.items.map((v, i) => (
                  <option key={v.id} value={v.id}>
                    {i + 1}. {v.kind}
                    {v.kind === 'Panel' && v.missing ? ' (missing frame)' : ''}
                  </option>
                ))}
              </select>
            </label>
            {active && (
              <>
                {active.kind === 'Panel' ? (
                  <>
                    <section>
                      {field(
                        'Frame',
                        active.frame + 1,
                        (v) => refresh({ ...active, frame: v - 1 }),
                        1,
                        snapshot.animation.frameCount,
                      )}
                      <button disabled={active.missing} onClick={() => openView(active)}>
                        {active.source?.kind === 'independent'
                          ? 'Edit independent scene'
                          : active.source
                            ? 'Edit variation'
                            : 'Open view'}
                      </button>
                      {!active.frozen && !active.missing && (
                        <>
                          {!active.source && (
                            <button onClick={() => editPose(active, false)}>
                              Create variation
                            </button>
                          )}
                          {active.source?.kind !== 'independent' && (
                            <button onClick={() => editPose(active, true)}>Make independent</button>
                          )}
                        </>
                      )}
                      {(active.source || active.missing) && (
                        <button
                          onClick={() =>
                            refresh({
                              ...active,
                              source: undefined,
                              frame: view.frame,
                              camera: view.camera,
                              projection: view.projection,
                            })
                          }
                        >
                          Relink to current view
                        </button>
                      )}
                      <button
                        onClick={() =>
                          active.missing
                            ? update({ ...active, frozen: true, missing: false })
                            : refresh(active, !active.frozen)
                        }
                      >
                        {active.frozen ? 'Make live' : active.missing ? 'Keep preview' : 'Freeze'}
                      </button>
                    </section>
                    <section>
                      {(['horizontal', 'vertical', 'diagonal'] as const).map((dir) => (
                        <button
                          key={dir}
                          onClick={() => {
                            const parts = splitPanel(active, dir);
                            if (parts.length < 2) {
                              report('This panel is too small to split.');
                              return;
                            }
                            if (book.rtl && dir === 'vertical') parts.reverse();
                            replace(page.items.flatMap((v) => (v.id === active.id ? parts : [v])));
                            select(parts[0].id);
                          }}
                        >
                          Split {dir}
                        </button>
                      ))}
                    </section>
                  </>
                ) : (
                  ['Text', 'Balloon', 'SFX'].includes(active.kind) && (
                    <>
                      <label>
                        Lettering
                        <textarea
                          value={active.text}
                          onChange={(e) => update({ ...active, text: e.target.value })}
                        />
                      </label>
                      <section>
                        {field('Size', active.size, (size) => update({ ...active, size }), 1, 120)}
                        <button onClick={() => update({ ...active, vertical: !active.vertical })}>
                          {active.vertical ? 'Set horizontal' : 'Set vertical'}
                        </button>
                      </section>
                    </>
                  )
                )}
                <section>
                  {(['x', 'y', 'width', 'height'] as const).map((k) =>
                    field(
                      k + ' (mm)',
                      active[k],
                      (v) => update({ ...active, [k]: v }),
                      k === 'x' || k === 'y' ? -2000 : 1,
                    ),
                  )}
                  <button
                    onClick={() => {
                      replace(page.items.filter((v) => v.id !== active.id));
                      select('');
                    }}
                  >
                    Remove {active.kind}
                  </button>
                </section>
              </>
            )}
          </fieldset>
        </aside>
      </article>
    </dialog>
  );
}
