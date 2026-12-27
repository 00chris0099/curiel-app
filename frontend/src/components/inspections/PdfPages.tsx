import { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';

// Each sheet is drawn when it comes near the screen, so a long report stays light on a phone.
function PdfPage({ document: pdf, number, ratio }: { document: PDFDocumentProxy; number: number; ratio: number }) {
    const canvas = useRef<HTMLCanvasElement>(null);
    const [visible, setVisible] = useState(false);

    useEffect(() => {
        const target = canvas.current;
        if (!target) return;
        const observer = new IntersectionObserver(([entry]) => setVisible(entry.isIntersecting), { rootMargin: '100% 0px' });
        observer.observe(target);
        return () => observer.disconnect();
    }, []);

    useEffect(() => {
        const target = canvas.current;
        if (!target || !visible) return;
        let cancelled = false;
        let task: { cancel: () => void; promise: Promise<void> } | undefined;
        void (async () => {
            const page = await pdf.getPage(number);
            if (cancelled) return;
            const width = Math.min(1800, target.clientWidth * Math.max(2, window.devicePixelRatio || 1));
            const viewport = page.getViewport({ scale: width / page.getViewport({ scale: 1 }).width });
            target.width = Math.round(viewport.width);
            target.height = Math.round(viewport.height);
            const context = target.getContext('2d');
            if (!context) return;
            task = page.render({ canvasContext: context, viewport });
            await task.promise;
        })().catch(() => undefined);
        return () => {
            cancelled = true;
            task?.cancel();
            target.width = 0; // Release the memory of sheets that are far away.
        };
    }, [number, pdf, visible]);

    return <canvas ref={canvas} role="img" aria-label={`Página ${number} de ${pdf.numPages}`}
        className="block w-full bg-white shadow-md" style={{ aspectRatio: ratio }} />;
}

export function PdfPages({ file }: { file: Blob }) {
    const [loaded, setLoaded] = useState<{ pdf: PDFDocumentProxy; ratio: number }>();
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        let cancelled = false;
        let pdf: PDFDocumentProxy | undefined;
        void (async () => {
            const { getPdfDocument } = await import('../../features/pdf-editor/utils/pdfSetup');
            const opened = await getPdfDocument(await file.arrayBuffer());
            if (cancelled) { void opened.destroy(); return; }
            pdf = opened;
            const { width, height } = (await opened.getPage(1)).getViewport({ scale: 1 });
            if (!cancelled) setLoaded({ pdf: opened, ratio: width / height });
        })().catch(() => { if (!cancelled) setFailed(true); });
        return () => { cancelled = true; void pdf?.destroy(); };
    }, [file]);

    if (failed) return <p role="alert" className="self-center px-4 text-sm">Este equipo no pudo mostrar el PDF. Puedes descargarlo para verlo.</p>;
    if (!loaded) return <p role="status" className="self-center px-4 text-sm">Abriendo el PDF…</p>;
    return (
        <div aria-label="Vista previa del informe en PDF" role="region" tabIndex={0} className="h-full w-full overflow-y-auto p-2 sm:p-6">
            <div className="mx-auto max-w-[850px] space-y-3 sm:space-y-5">
                {Array.from({ length: loaded.pdf.numPages }, (_, index) =>
                    <PdfPage key={index} document={loaded.pdf} number={index + 1} ratio={loaded.ratio} />)}
            </div>
        </div>
    );
}
