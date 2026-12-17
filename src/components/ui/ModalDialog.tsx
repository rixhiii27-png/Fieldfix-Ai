import React, { useEffect } from 'react';
import { X } from 'lucide-react';

interface ModalDialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  maxWidthClass?: string;
}

export const ModalDialog: React.FC<ModalDialogProps> = ({
  open,
  onClose,
  title,
  subtitle,
  children,
  maxWidthClass = 'max-w-lg',
}) => {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[80] bg-[#0A0908]/85 flex items-end sm:items-center justify-center sm:p-4 no-print"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ff-modal-title"
      onClick={onClose}
    >
      <div
        className={`w-full ${maxWidthClass} bg-[#12100E] border-t sm:border border-[#5E503F]/75 rounded-t-2xl sm:rounded-2xl shadow-2xl shadow-black/80 overflow-hidden ff-sheet-enter`}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Mobile Sheet Drag Indicator */}
        <div className="sm:hidden flex justify-center pt-2.5 pb-1 bg-[#181412]">
          <span className="w-9 h-1 rounded-full bg-[#5E503F]/75" aria-hidden="true" />
        </div>

        <div className="px-5 py-3.5 sm:py-4 border-b border-[#5E503F]/55 flex items-start justify-between gap-4 bg-[#181412]">
          <div className="min-w-0">
            <h2 id="ff-modal-title" className="font-display text-base font-semibold text-[#F2F4F3] truncate">
              {title}
            </h2>
            {subtitle && <p className="text-xs text-[#A9927D] mt-0.5 leading-snug">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center border border-[#5E503F]/60 text-[#A9927D] hover:text-[#F2F4F3] hover:border-[#A9927D] transition-colors cursor-pointer shrink-0 ff-press"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] sm:pb-5 max-h-[82vh] overflow-y-auto">
          {children}
        </div>
      </div>
    </div>
  );
};
