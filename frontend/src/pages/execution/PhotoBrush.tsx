import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { Undo2 } from 'lucide-react';
import { paintPhotoMarks, unrotatePhotoPoint, type PhotoPoint, type PhotoStroke } from '../../utils/inspectionPhotoInput';

const colors = [
    { name: 'Rojo', value: '#e11d2e' }, { name: 'Amarillo', value: '#facc15' }, { name: 'Verde', value: '#22c55e' },
    { name: 'Azul', value: '#2563eb' }, { name: 'Blanco', value: '#ffffff' }, { name: 'Negro', value: '#111827' },
];
const maxStrokes = 60;
const maxPoints = 600;

type Props = {
    photo: string;
    turns: number;
    marks: PhotoPoint[];
    strokes: PhotoStroke[];
    onAdd: (stroke: PhotoStroke) => void;
    onUndo: () => void;
    onClose: () => void;
};

// Draw with a finger over the whole screen. Each stroke is kept in the draft as soon as the finger is lifted.
export function PhotoBrush({ photo, turns, marks, strokes, onAdd, onUndo, onClose }: Props) {
    const canvas = useRef<HTMLCanvasElement>(null);
    const image = useRef<HTMLImageElement>(null);
    const active = useRef<{ pointer: number; stroke: PhotoStroke } | null>(null);
    const [color, setColor] = useState(colors[0].value);
    const [size, setSize] = useState<{ width: number; height: number }>();
    const sideways = turns % 2 !== 0;

    const paint = () => {
        const target = canvas.current;
        const source = image.current;
        const context = target?.getContext('2d');
        if (!target || !source || !context || !size) return;
        context.setTransform(1, 0, 0, 1, 0, 0);
        context.clearRect(0, 0, target.width, target.height);
        context.translate(target.width / 2, target.height / 2);
        context.rotate(turns * Math.PI / 2);
        context.drawImage(source, -size.width / 2, -size.height / 2, size.width, size.height);
        paintPhotoMarks(context, size.width, size.height, marks, active.current ? [...strokes, active.current.stroke] : strokes);
    };
    const repaint = useRef(paint);
    useEffect(() => { repaint.current = paint; paint(); });

    const close = useRef(onClose);
    useEffect(() => { close.current = onClose; }, [onClose]);
    useEffect(() => {
        const escape = (event: KeyboardEvent) => {
            if (event.key !== 'Escape') return;
            event.stopPropagation(); // Only leave the brush, not the section underneath.
            close.current();
        };
        document.addEventListener('keydown', escape, true);
        return () => document.removeEventListener('keydown', escape, true);
    }, []);

    const pointAt = (event: { clientX: number; clientY: number }): PhotoPoint | undefined => {
        const rect = canvas.current?.getBoundingClientRect();
        if (!rect?.width || !rect.height) return;
        const inside = (value: number) => Math.min(1, Math.max(0, value));
        return unrotatePhotoPoint({ x: inside((event.clientX - rect.left) / rect.width), y: inside((event.clientY - rect.top) / rect.height) }, turns);
    };

    const start = (event: PointerEvent<HTMLCanvasElement>) => {
        const point = pointAt(event);
        if (!point || active.current || event.button !== 0 || strokes.length >= maxStrokes) return;
        event.currentTarget.setPointerCapture?.(event.pointerId);
        active.current = { pointer: event.pointerId, stroke: { color, points: [point] } };
        repaint.current();
    };
    const move = (event: PointerEvent<HTMLCanvasElement>) => {
        const current = active.current;
        const point = pointAt(event);
        if (!current || current.pointer !== event.pointerId || !point) return;
        const { points } = current.stroke;
        const last = points[points.length - 1];
        if (points.length >= maxPoints || Math.hypot(point.x - last.x, point.y - last.y) < 0.004) return;
        points.push(point);
        repaint.current();
    };
    const finish = (event: PointerEvent<HTMLCanvasElement>) => {
        const current = active.current;
        if (!current || current.pointer !== event.pointerId) return;
        active.current = null;
        onAdd(current.stroke);
    };

    return createPortal(
        <div role="dialog" aria-modal="true" aria-label="Marcar foto" className="fixed inset-0 z-[60] flex flex-col bg-black text-white">
            <div className="flex items-center justify-between gap-2 px-3 py-2">
                <button type="button" onClick={onUndo} disabled={!strokes.length && !marks.length}
                    className="inline-flex min-h-11 items-center gap-2 rounded-full px-3 font-semibold disabled:opacity-40">
                    <Undo2 aria-hidden="true" className="size-5" /> Deshacer
                </button>
                <button type="button" autoFocus onClick={onClose} className="min-h-11 rounded-full bg-white px-5 font-bold text-slate-900">Listo</button>
            </div>
            <div className="relative min-h-0 flex-1">
                <img ref={image} src={photo} alt="" className="hidden"
                    onLoad={event => setSize({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight })} />
                <canvas ref={canvas} aria-label="Foto para dibujar" onPointerDown={start} onPointerMove={move} onPointerUp={finish} onPointerCancel={finish}
                    width={size ? sideways ? size.height : size.width : 0} height={size ? sideways ? size.width : size.height : 0}
                    style={size && { aspectRatio: sideways ? `${size.height} / ${size.width}` : `${size.width} / ${size.height}` }}
                    className="absolute inset-0 m-auto max-h-full max-w-full touch-none select-none" />
            </div>
            <div role="radiogroup" aria-label="Color del pincel" className="flex justify-center gap-1 px-2 py-3">
                {colors.map(option => (
                    <button key={option.value} type="button" role="radio" aria-checked={color === option.value} aria-label={option.name}
                        onClick={() => setColor(option.value)} className="grid size-12 place-items-center rounded-full">
                        <span className={`rounded-full border-2 border-white ${color === option.value ? 'size-10' : 'size-7'}`} style={{ background: option.value }} />
                    </button>
                ))}
            </div>
        </div>, document.body);
}
