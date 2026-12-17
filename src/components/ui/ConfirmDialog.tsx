import React from 'react';
import { AlertTriangle, ShieldAlert } from 'lucide-react';
import { ModalDialog } from './ModalDialog';

interface ConfirmDialogProps {
  open: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'warning' | 'primary';
  busy?: boolean;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  open,
  onCancel,
  onConfirm,
  title,
  description,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  tone = 'warning',
  busy = false,
}) => {
  const Icon = tone === 'danger' ? ShieldAlert : AlertTriangle;
  const iconTone =
    tone === 'danger'
      ? 'text-[#E07A86] bg-[#49111C]/45 border-[#C84B59]/55'
      : tone === 'warning'
        ? 'text-[#C68B45] bg-[#C68B45]/12 border-[#C68B45]/45'
        : 'text-[#A9927D] bg-[#181412] border-[#5E503F]/60';

  return (
    <ModalDialog open={open} onClose={onCancel} title={title} maxWidthClass="max-w-md">
      <div className="space-y-4">
        <div className="flex items-start gap-3">
          <div
            className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${iconTone}`}
          >
            <Icon className="w-5 h-5" />
          </div>
          <p className="text-[13px] text-[#A9927D] leading-relaxed">{description}</p>
        </div>

        <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 pt-2">
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="ff-btn-secondary min-h-[44px] px-4 py-2 text-xs font-medium cursor-pointer disabled:opacity-50"
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            className={`min-h-[44px] px-4 py-2 text-xs font-semibold rounded-xl border transition-colors cursor-pointer disabled:opacity-50 ff-press ${
              tone === 'danger'
                ? 'bg-[#C84B59] border-[#E07A86]/60 text-[#F2F4F3] hover:bg-[#b23d4b]'
                : 'ff-btn-primary'
            }`}
          >
            {busy ? 'Working...' : confirmLabel}
          </button>
        </div>
      </div>
    </ModalDialog>
  );
};
