import * as pdfjsLib from 'pdfjs-dist';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export function getPdfDocument(data: ArrayBuffer): Promise<PDFDocumentProxy> {
    return pdfjsLib.getDocument({ data, useWorkerFetch: false, useSystemFonts: true }).promise;
}
