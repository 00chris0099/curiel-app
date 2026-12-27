import { memo, useCallback, type ReactNode } from 'react';
import { CustomIcon, type CustomIconName } from '../../components/CustomIcon';
import { ModuleSheet } from './ModuleSheet';

type ModuleDefinition = {
    id: string;
    title: string;
    icon: CustomIconName;
    count: number;
};

type ModuleGridProps = {
    modules: ModuleDefinition[];
    children: ReactNode[];
    activeModule: string | null;
    onActiveModuleChange: (id: string | null) => void;
};

export const ModuleGrid = memo(({ modules, children, activeModule, onActiveModuleChange }: ModuleGridProps) => {
    const closeModule = useCallback(() => onActiveModuleChange(null), [onActiveModuleChange]);
    const activeIndex = activeModule ? modules.findIndex((m) => m.id === activeModule) : -1;
    const activeDef = activeIndex >= 0 ? modules[activeIndex] : null;

    const handleToggle = (id: string) => {
        onActiveModuleChange(activeModule === id ? null : id);
    };

    return (
        <>
            {/* Grid of icon cards — 2 columns, 3 on wider screens */}
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-4">
                {modules.map((mod) => {
                    const isActive = activeModule === mod.id;
                    return (
                        <button
                            key={mod.id}
                            type="button"
                            onClick={() => handleToggle(mod.id)}
                            className={`group relative flex flex-col items-center gap-2 rounded-2xl border px-2 py-3.5 transition-all active:scale-[0.97] sm:p-6 ${
                                isActive
                                    ? 'border-primary-500 bg-primary-50 shadow-sm dark:border-primary-400 dark:bg-primary-900/20'
                                    : 'border-gray-200 bg-white hover:border-gray-300 hover:shadow-sm dark:border-gray-700 dark:bg-gray-900 dark:hover:border-gray-600'
                            }`}
                        >
                            {/* Badge */}
                            {mod.count > 0 && (
                                <span className="absolute right-3 top-3 flex h-5 min-w-[20px] items-center justify-center rounded-full bg-primary-100 px-1.5 text-[10px] font-bold text-primary-700 dark:bg-primary-900/40 dark:text-primary-300 sm:text-xs">
                                    {mod.count}
                                </span>
                            )}

                            {/* Icon */}
                            <div className={`flex h-12 w-12 items-center justify-center rounded-2xl transition-colors sm:h-16 sm:w-16 ${
                                isActive
                                    ? 'bg-primary-100 dark:bg-primary-900/30'
                                    : 'bg-gray-100 group-hover:bg-gray-200 dark:bg-gray-800 dark:group-hover:bg-gray-700'
                            }`}>
                                <CustomIcon name={mod.icon} size="sm" tone={isActive ? 'blue' : 'mist'} />
                            </div>

                            {/* Title */}
                            <span className={`text-sm font-semibold sm:text-base ${isActive ? 'text-primary-700 dark:text-primary-300' : 'text-gray-700 dark:text-gray-300'}`}>
                                {mod.title}
                            </span>
                        </button>
                    );
                })}
            </div>

            {/* Universal Module Sheet Modal (both Mobile and Desktop Web) */}
            {activeDef && (
                <ModuleSheet
                    isOpen={true}
                    title={activeDef.title}
                    icon={activeDef.icon}
                    onClose={closeModule}
                >
                    {children[activeIndex]}
                </ModuleSheet>
            )}
        </>
    );
});
ModuleGrid.displayName = 'ModuleGrid';
