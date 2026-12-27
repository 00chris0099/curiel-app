import type { DepartmentServiceType, LimaDistrict, PropertyType } from '../../types';

export const districtOptions: LimaDistrict[] = [
    'Miraflores',
    'San Isidro',
    'Santiago de Surco',
    'San Borja',
    'La Molina',
    'Jesús María',
    'Magdalena',
    'Pueblo Libre',
    'Lince',
    'Barranco',
    'Chorrillos',
    'San Miguel',
    'Cercado de Lima',
    'Ate',
    'Breña',
    'Comas',
    'El Agustino',
    'Independencia',
    'La Victoria',
    'Los Olivos',
    'Rímac',
    'San Juan de Lurigancho',
    'San Juan de Miraflores',
    'San Luis',
    'San Martín de Porres',
    'Santa Anita',
    'Surquillo',
    'Villa El Salvador',
    'Villa María del Triunfo',
    'Otro',
];
export const propertyTypeOptions: PropertyType[] = ['Departamento', 'Dúplex', 'Penthouse'];

const plain = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
const districtAliases: Record<string, LimaDistrict> = {
    surco: 'Santiago de Surco', 'magdalena del mar': 'Magdalena', 'ate vitarte': 'Ate',
};

/** Finds a district written as its own part of the address, so "Av. La Molina 120" is not taken for one. */
export const readAddress = (address: string): { address: string; district?: LimaDistrict } => {
    const parts = address.split(',').map((part) => part.trim());
    const find = (part: string) => districtAliases[plain(part)]
        ?? districtOptions.find((option) => option !== 'Otro' && plain(option) === plain(part));
    const index = parts.findIndex((part, position) => position > 0 && Boolean(find(part)));
    if (index < 0) return { address };
    // Map results end in "..., Lima, 15074, Perú"; the report only needs the street.
    const fromMap = plain(parts[parts.length - 1]) === 'peru';
    return { address: fromMap ? parts.slice(0, index).join(', ') : address, district: find(parts[index]) };
};

/** Today in Lima plus some days, as the date input expects it. */
export const limaDate = (days = 0, now = new Date()) =>
    new Date(now.getTime() - 5 * 60 * 60 * 1000 + days * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

export type DepartmentInspectionFormState = {
    serviceType: DepartmentServiceType;
    scheduledDate: string;
    scheduledTime: string;
    clientFullName: string;
    clientPhone: string;
    clientEmail: string;
    district: LimaDistrict | '';
    exactAddress: string;
    buildingName: string;
    arrivalReference: string;
    propertyType: PropertyType;
    apartmentNumber: string;
    inspectorId: string;
    observations: string;
    squareMeters: string;
};

export const initialFormState: DepartmentInspectionFormState = {
    serviceType: 'Entrega de departamento',
    scheduledDate: '',
    scheduledTime: '',
    clientFullName: '',
    clientPhone: '',
    clientEmail: '',
    district: '',
    exactAddress: '',
    buildingName: '',
    arrivalReference: '',
    propertyType: 'Departamento',
    apartmentNumber: '',
    inspectorId: '',
    observations: '',
    squareMeters: '',
};
