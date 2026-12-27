import { useState, type ReactNode } from 'react';
import { coverVerticalFrame } from '../utils/inspectionPhotoInput';

// Same 3:4 vertical frame as the report: turning the photo never turns the frame.
export function VerticalPhoto({ src, turns = 0, alt, className = '', children }: {
    src: string; turns?: number; alt: string; className?: string; children?: ReactNode;
}) {
    const [ratio, setRatio] = useState(3 / 4);
    return (
        <div className={`relative aspect-[3/4] overflow-hidden ${className}`}>
            <div className="absolute left-1/2 top-1/2" style={{ ...coverVerticalFrame(ratio, turns), transform: `translate(-50%, -50%) rotate(${turns * 90}deg)` }}>
                <img src={src} alt={alt} decoding="async" draggable={false} className="block h-full w-full max-w-none"
                    onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) => { if (naturalWidth && naturalHeight) setRatio(naturalWidth / naturalHeight); }} />
                {children}
            </div>
        </div>
    );
}
