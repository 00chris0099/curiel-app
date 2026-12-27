import { useEffect, useState, type RefObject } from 'react';

// Gives the header's space back while the person moves down; moving up brings it back.
export function useHideOnScroll(container: RefObject<HTMLElement | null>, active: boolean) {
    const [hidden, setHidden] = useState(false);

    useEffect(() => {
        const target = container.current;
        if (!active || !target) return;
        let last = target.scrollTop;
        const onScroll = () => {
            const top = target.scrollTop;
            if (top < 48) setHidden(false);
            else if (Math.abs(top - last) < 8) return;
            else setHidden(top > last);
            last = top;
        };
        target.addEventListener('scroll', onScroll, { passive: true });
        return () => target.removeEventListener('scroll', onScroll);
    }, [active, container]);

    return hidden;
}
