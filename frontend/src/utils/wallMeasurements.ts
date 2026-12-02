import type { InspectionArea } from '../types';

export const isWallArea = (name: string) => name.trim().toUpperCase() === 'MUROS Y VANOS';

export function wallRemainder(total: number | null | undefined, areas: InspectionArea[]) {
    if (!total || !Number.isFinite(total) || total <= 0) return null;
    const measured = areas.filter(area => !isWallArea(area.name))
        .reduce((sum, area) => sum + Math.round(Number(area.calculatedAreaM2 ?? 0) * 100), 0);
    return (Math.round(total * 100) - measured) / 100;
}
