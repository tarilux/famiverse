import type { CSSProperties, ReactNode } from 'react';
import { api } from '../api';
import { opsToLines, orderedMarker, type LineFormat, type RichOp, type Run } from './rich';

const SIZE = { small: '0.8em', large: '1.3em', huge: '1.7em' } as const;
const FONT = { serif: 'Georgia, "Noto Serif", serif', monospace: '"Noto Mono", Consolas, monospace' } as const;

function RunView({ r }: { r: Run }) {
  const style: CSSProperties = {};
  if (r.bold) style.fontWeight = 700;
  if (r.italic) style.fontStyle = 'italic';
  const deco = [r.underline && 'underline', r.strike && 'line-through'].filter(Boolean).join(' ');
  if (deco) style.textDecoration = deco;
  if (r.color) style.color = r.color;
  if (r.background) style.background = r.background;
  if (r.font) style.fontFamily = FONT[r.font];
  if (r.size) style.fontSize = SIZE[r.size];
  let node: ReactNode = r.code ? <code style={style}>{r.text}</code> : <span style={style}>{r.text}</span>;
  if (r.script === 'sub') node = <sub>{node}</sub>;
  if (r.script === 'super') node = <sup>{node}</sup>;
  if (r.link) node = <a href={r.link} target="_blank" rel="noopener noreferrer">{node}</a>;
  return node;
}

/** Affichage à l'écran d'un document en texte riche, sur une feuille blanche. onToggle : cocher une case (numéro du « \n »). */
export function RichView({ ops, onToggle }: { ops: RichOp[]; onToggle?: (nl: number) => void }) {
  const lines = opsToLines(ops);
  const counters: number[] = [];
  return (
    <div className="rich-paper rich-view">
      {lines.map((l, i) => {
        if (l.kind !== 'text' || l.format.list !== 'ordered') counters.length = 0;
        if (l.kind === 'divider') return <hr key={i} className="rich-divider" />;
        if (l.kind === 'image') return <figure key={i} className="rich-image"><img src={api.documentImageUrl(l.imageId)} alt="" /></figure>;
        if (l.kind === 'row') return <div key={i} className="rich-row"><span dir="auto">{l.label}</span><span className="rich-row-dots" /><b dir="auto">{l.value}</b></div>;
        const f: LineFormat = l.format;
        const level = f.indent ?? 0;
        const content = l.runs.length ? l.runs.map((r, j) => <RunView key={j} r={r} />) : <br />;
        let marker: ReactNode = null;
        if (f.list === 'bullet') marker = <span className="rich-marker">{level % 2 ? '◦' : '•'}</span>;
        else if (f.list === 'ordered') {
          counters.length = level + 1;
          counters[level] = (counters[level] ?? 0) + 1;
          marker = <span className="rich-marker">{orderedMarker(counters[level], level)}</span>;
        } else if (f.list === 'checked' || f.list === 'unchecked') {
          marker = <input type="checkbox" className="rich-marker" checked={f.list === 'checked'} disabled={!onToggle} onChange={() => onToggle?.(l.nl)} />;
        }
        const style: CSSProperties = {
          ...(level ? { paddingInlineStart: `calc(${level * 2}em${f.blockquote ? ' + 14px' : ''})` } : {}),
          ...(f.align ? { textAlign: f.align } : {}),
        };
        const dir = f.rtl ? 'rtl' : 'auto';
        const cls = [f.blockquote && 'rich-quote', f.code && 'rich-code', marker && 'rich-li'].filter(Boolean).join(' ') || undefined;
        const Tag = f.header === 1 ? 'h2' : f.header === 2 ? 'h3' : f.header === 3 ? 'h4' : 'p';
        return <Tag key={i} dir={dir} className={cls} style={style}>{marker}{marker ? <span>{content}</span> : content}</Tag>;
      })}
    </div>
  );
}
