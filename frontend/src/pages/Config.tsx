import { useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import apiClient, { getApiErrorMessage } from '../api/axios';
import { CustomIcon } from '../components/CustomIcon';
import { ReportContactSettings } from '../components/ReportContactSettings';
import { useAuthStore } from '../store/authStore';
import { useConfirmDialog } from '../components/common/useConfirmDialog';

export const Config = () => {
    const { confirm, ConfirmDialog } = useConfirmDialog();
    const isMasterAdmin = useAuthStore(({ user }) => user?.isMasterAdmin === true);
    const [signatureUrl, setSignatureUrl] = useState<string | null>(null);
    const [isUploadingSignature, setIsUploadingSignature] = useState(false);
    const signatureInputRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
        const loadSignature = async () => {
            try {
                const response = await apiClient.get('/admin/settings/signature');
                setSignatureUrl(response.data?.data?.url || null);
            } catch {
                setSignatureUrl(null);
            }
        };
        loadSignature();
    }, []);

    const handleUploadSignature = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;

        if (!['image/png', 'image/jpeg'].includes(file.type)) {
            toast.error('Solo se aceptan imágenes PNG o JPG');
            return;
        }

        if (file.size > 8 * 1024 * 1024) {
            toast.error('La imagen no debe superar 8 MB');
            return;
        }

        setIsUploadingSignature(true);
        try {
            const formData = new FormData();
            formData.append('signature', file);
            const response = await apiClient.put('/admin/settings/signature', formData, {
                headers: { 'Content-Type': 'multipart/form-data' }
            });
            setSignatureUrl(response.data?.data?.url || null);
            toast.success('Firma actualizada');
        } catch (error: unknown) {
            toast.error(getApiErrorMessage(error, 'Error al subir firma'));
        } finally {
            setIsUploadingSignature(false);
            if (signatureInputRef.current) signatureInputRef.current.value = '';
        }
    };

    const handleDeleteSignature = async () => {
        const confirmed = await confirm({
            title: 'Eliminar Firma',
            message: '¿Estás seguro de eliminar la firma del administrador?',
            confirmText: 'Eliminar',
            variant: 'danger'
        });
        if (!confirmed) return;
        try {
            await apiClient.delete('/admin/settings/signature');
            setSignatureUrl(null);
            toast.success('Firma eliminada');
        } catch (error: unknown) {
            toast.error(getApiErrorMessage(error, 'Error al eliminar firma'));
        }
    };

    return (
        <div className="space-y-3 sm:space-y-5 pb-10 animate-in fade-in duration-300">
            <ConfirmDialog />
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div>
                    <h1 className="text-2xl font-bold tracking-tight text-gray-900 dark:text-white">Configuración</h1>
                    <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">Datos y firma que salen en el informe.</p>
                </div>
            </div>

            {isMasterAdmin && <ReportContactSettings />}

            {/* Firma del administrador */}
            <div className="rounded-lg border border-gray-200 bg-white p-5 dark:border-gray-800 dark:bg-gray-900">
                <div className="flex items-center gap-3 mb-4">
                    <CustomIcon name="note-pencil" size="sm" tone="cream" />
                    <div>
                        <h2 className="text-sm font-bold text-gray-900 dark:text-white">Firma del informe</h2>
                        <p className="text-xs text-gray-500 dark:text-gray-400">Es la única firma del informe. Se recorta el borde vacío para que se vea a buen tamaño.</p>
                    </div>
                </div>

                {signatureUrl ? (
                    <div className="flex items-center gap-4">
                        <div className="rounded-lg border border-gray-200 bg-gray-50 p-3 dark:border-gray-700 dark:bg-gray-800">
                            <img src={signatureUrl} alt="Firma del admin" className="h-16 w-auto object-contain" />
                        </div>
                        <div className="flex items-center gap-2">
                            <button
                                onClick={() => signatureInputRef.current?.click()}
                                disabled={isUploadingSignature}
                                className="rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-xs font-medium text-gray-700 transition-colors hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300"
                            >
                                {isUploadingSignature ? 'Subiendo...' : 'Cambiar firma'}
                            </button>
                            <button
                                onClick={handleDeleteSignature}
                                className="rounded-lg px-3 py-1.5 text-xs font-medium text-red-600 transition-colors hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-900/20"
                            >
                                Eliminar
                            </button>
                        </div>
                    </div>
                ) : (
                    <button
                        onClick={() => signatureInputRef.current?.click()}
                        disabled={isUploadingSignature}
                        className="flex items-center gap-2 rounded-lg border border-dashed border-gray-300 bg-gray-50 px-4 py-6 text-sm text-gray-500 transition-colors hover:border-gray-400 hover:bg-gray-100 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-400 dark:hover:border-gray-600 w-full justify-center"
                    >
                        <CustomIcon name="plus" size="xs" tone="mist" />
                        {isUploadingSignature ? 'Subiendo...' : 'Subir firma (PNG o JPG, máx. 8 MB)'}
                    </button>
                )}

                <input
                    ref={signatureInputRef}
                    type="file"
                    accept="image/png,image/jpeg"
                    className="hidden"
                    onChange={handleUploadSignature}
                />
            </div>
        </div>
    );
};
