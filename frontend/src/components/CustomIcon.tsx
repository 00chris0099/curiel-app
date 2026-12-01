import type { CSSProperties } from 'react';

import arrowLeft from '../assets/custom-icons/ACCIONES/Arrow_left.webp';
import arrowRight from '../assets/custom-icons/ACCIONES/Arrow_right.webp';
import saveIcon from '../assets/custom-icons/ACCIONES/Floppy_disk_save.webp';
import pencilIcon from '../assets/custom-icons/ACCIONES/PENCIL.webp';
import plusIcon from '../assets/custom-icons/ACCIONES/PLUS.webp';
import dotsThreeIcon from '../assets/custom-icons/ACCIONES/three_dots_icon.webp';
import trashIcon from '../assets/custom-icons/ACCIONES/Trash_icon_outline_black.webp';
import bathIcon from '../assets/custom-icons/EJECUCION_TECNICA/BATH.webp';
import bedIcon from '../assets/custom-icons/EJECUCION_TECNICA/BED.webp';
import cameraIcon from '../assets/custom-icons/EJECUCION_TECNICA/CAMERA.webp';
import doorIcon from '../assets/custom-icons/EJECUCION_TECNICA/DOOR.webp';
import roomsIcon from '../assets/custom-icons/EJECUCION_TECNICA/GRID-4___ROOMS.webp';
import imageIcon from '../assets/custom-icons/EJECUCION_TECNICA/IMAGE.webp';
import notePencilIcon from '../assets/custom-icons/EJECUCION_TECNICA/NOTE-PENCIL.webp';
import sofaIcon from '../assets/custom-icons/EJECUCION_TECNICA/SOFA.webp';
import utensilsIcon from '../assets/custom-icons/EJECUCION_TECNICA/UTENSILS.webp';
import warningIcon from '../assets/custom-icons/EJECUCION_TECNICA/WARNING.webp';
import wrenchIcon from '../assets/custom-icons/EJECUCION_TECNICA/WRENCH.webp';
import syncIcon from '../assets/custom-icons/OFFLINE_SYNC/Arrows_clockwise.webp';
import cloudIcon from '../assets/custom-icons/OFFLINE_SYNC/Cloud.webp';
import uploadCloudIcon from '../assets/custom-icons/OFFLINE_SYNC/CLOUD-ARROW-UP.webp';
import databaseIcon from '../assets/custom-icons/OFFLINE_SYNC/Database.webp';
import warningCircleIcon from '../assets/custom-icons/OFFLINE_SYNC/Warning_circle.webp';
import wifiIcon from '../assets/custom-icons/OFFLINE_SYNC/wifi.webp';
import wifiOffIcon from '../assets/custom-icons/OFFLINE_SYNC/wifi-off.webp';
import downloadIcon from '../assets/custom-icons/REPORTES/Download.webp';
import filePdfIcon from '../assets/custom-icons/REPORTES/file-pdf.webp';
import printerIcon from '../assets/custom-icons/REPORTES/Printer.webp';
import sealCheckIcon from '../assets/custom-icons/REPORTES/SEAL-CHECK___BADGE-CHECK.webp';
import bellIcon from '../assets/custom-icons/NAVEGACION/bell.webp';
import buildingsIcon from '../assets/custom-icons/NAVEGACION/buildings.webp';
import clipboardCheckIcon from '../assets/custom-icons/NAVEGACION/clipboard-check.webp';
import dashboardIcon from '../assets/custom-icons/NAVEGACION/dashboard.webp';
import filterIcon from '../assets/custom-icons/NAVEGACION/filter.webp';
import homeIcon from '../assets/custom-icons/NAVEGACION/home.webp';
import houseIcon from '../assets/custom-icons/NAVEGACION/house.webp';
import searchIcon from '../assets/custom-icons/NAVEGACION/search.webp';
import settingsIcon from '../assets/custom-icons/NAVEGACION/settings.webp';
import userGearIcon from '../assets/custom-icons/NAVEGACION/user-gear.webp';
import usersIcon from '../assets/custom-icons/NAVEGACION/users.webp';
import calendarIcon from '../assets/custom-icons/INSPECCION/calendar.webp';
import checkCircleIcon from '../assets/custom-icons/INSPECCION/check-circle.webp';
import clockIcon from '../assets/custom-icons/INSPECCION/clock.webp';
import folderOpenIcon from '../assets/custom-icons/INSPECCION/folder-open.webp';
import mapPinIcon from '../assets/custom-icons/INSPECCION/map-pin.webp';
import pauseIcon from '../assets/custom-icons/INSPECCION/pause.webp';
import playIcon from '../assets/custom-icons/INSPECCION/play.webp';
import rulerIcon from '../assets/custom-icons/INSPECCION/ruler.webp';
import undoIcon from '../assets/custom-icons/INSPECCION/undo  arrow-u-up-left.webp';
import xCircleIcon from '../assets/custom-icons/INSPECCION/x-circle.webp';

const iconRegistry = {
    'arrow-left': arrowLeft,
    'arrow-right': arrowRight,
    save: saveIcon,
    pencil: pencilIcon,
    plus: plusIcon,
    'dots-three': dotsThreeIcon,
    trash: trashIcon,
    bath: bathIcon,
    bed: bedIcon,
    camera: cameraIcon,
    door: doorIcon,
    rooms: roomsIcon,
    image: imageIcon,
    'note-pencil': notePencilIcon,
    sofa: sofaIcon,
    utensils: utensilsIcon,
    warning: warningIcon,
    wrench: wrenchIcon,
    sync: syncIcon,
    cloud: cloudIcon,
    'cloud-upload': uploadCloudIcon,
    database: databaseIcon,
    'warning-circle': warningCircleIcon,
    wifi: wifiIcon,
    'wifi-off': wifiOffIcon,
    download: downloadIcon,
    'file-pdf': filePdfIcon,
    printer: printerIcon,
    'seal-check': sealCheckIcon,
    bell: bellIcon,
    buildings: buildingsIcon,
    'clipboard-check': clipboardCheckIcon,
    dashboard: dashboardIcon,
    filter: filterIcon,
    home: homeIcon,
    house: houseIcon,
    search: searchIcon,
    settings: settingsIcon,
    'user-gear': userGearIcon,
    users: usersIcon,
    calendar: calendarIcon,
    'check-circle': checkCircleIcon,
    clock: clockIcon,
    'folder-open': folderOpenIcon,
    'map-pin': mapPinIcon,
    pause: pauseIcon,
    play: playIcon,
    ruler: rulerIcon,
    undo: undoIcon,
    'x-circle': xCircleIcon,
} as const;

export type CustomIconName = keyof typeof iconRegistry;
type IconTone = 'cream' | 'mist' | 'blue' | 'white' | 'sage' | 'rose' | 'amber';
type IconVariant = 'tile' | 'soft' | 'plain';
type IconSize = 'xs' | 'sm' | 'md' | 'lg';

type CustomIconProps = {
    name: CustomIconName;
    alt?: string;
    className?: string;
    imageClassName?: string;
    tone?: IconTone;
    variant?: IconVariant;
    size?: IconSize;
    spin?: boolean;
};

const toneClassMap: Record<IconTone, string> = {
    cream: 'icon-tone-cream',
    mist: 'icon-tone-mist',
    blue: 'icon-tone-blue',
    white: 'icon-tone-white',
    sage: 'icon-tone-sage',
    rose: 'icon-tone-rose',
    amber: 'icon-tone-amber',
};

const sizeStyleMap: Record<IconSize, CSSProperties> = {
    xs: { '--icon-wrapper-size': '48px', '--icon-image-size': '30px' } as CSSProperties,
    sm: { '--icon-wrapper-size': '58px', '--icon-image-size': '36px' } as CSSProperties,
    md: { '--icon-wrapper-size': '72px', '--icon-image-size': '44px' } as CSSProperties,
    lg: { '--icon-wrapper-size': '88px', '--icon-image-size': '54px' } as CSSProperties,
};

const plainIconSizeMap: Record<IconSize, CSSProperties> = {
    xs: { '--icon-image-size': '30px' } as CSSProperties,
    sm: { '--icon-image-size': '36px' } as CSSProperties,
    md: { '--icon-image-size': '44px' } as CSSProperties,
    lg: { '--icon-image-size': '54px' } as CSSProperties,
};

export const CustomIcon = ({
    name,
    alt,
    className = '',
    imageClassName = '',
    tone = 'cream',
    variant = 'tile',
    size = 'md',
    spin = false,
}: CustomIconProps) => {
    const src = iconRegistry[name];
    const wrapperClassName = [
        variant === 'plain' ? 'custom-icon custom-icon-plain' : `custom-icon custom-icon-${variant}`,
        variant === 'plain' ? '' : toneClassMap[tone],
        className,
    ].filter(Boolean).join(' ');

    return (
        <span
            className={wrapperClassName}
            style={variant === 'plain' ? plainIconSizeMap[size] : sizeStyleMap[size]}
            aria-hidden={alt ? undefined : true}
        >
            <img
                src={src}
                alt={alt ?? ''}
                className={[
                    'custom-icon-image',
                    spin ? 'animate-spin' : '',
                    imageClassName,
                ].filter(Boolean).join(' ')}
            />
        </span>
    );
};
