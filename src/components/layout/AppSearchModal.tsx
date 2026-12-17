import React, { useEffect, useRef } from 'react';
import { ArrowUpRight, Search, X } from 'lucide-react';
import { ModalDialog } from '../ui/ModalDialog';
import type { SearchResultItem } from './AppHeader';

interface AppSearchModalProps {
  open: boolean;
  query: string;
  results: SearchResultItem[];
  onQueryChange: (q: string) => void;
  onClose: () => void;
}

export const AppSearchModal: React.FC<AppSearchModalProps> = ({
  open,
  query,
  results,
  onQueryChange,
  onClose,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      const id = window.setTimeout(() => inputRef.current?.focus(), 60);
      return () => window.clearTimeout(id);
    }
  }, [open]);

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title="Search Workspace"
      subtitle="Jump to any module, 3D twin asset, equipment unit, work order, or fault event."
      maxWidthClass="max-w-lg"
    >
      <div className="space-y-4">
        <div className="relative">
          <Search className="w-4 h-4 text-[#8A7A68] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder="Type asset code, fault, work order, or module..."
            aria-label="Search workspace"
            className="w-full min-h-[46px] pl-10 pr-10 rounded-xl bg-[#0A0908] border border-[#5E503F]/65 text-sm text-[#F2F4F3] placeholder:text-[#8A7A68] focus:outline-none focus:border-[#A9927D]"
          />
          {query && (
            <button
              type="button"
              onClick={() => onQueryChange('')}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-[#8A7A68] hover:text-[#F2F4F3] cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {query.trim().length === 0 ? (
          <div className="rounded-xl p-4 bg-[#0A0908] border border-[#5E503F]/45 text-xs text-[#8A7A68] text-center">
            Try searching <span className="text-[#A9927D] font-mono-tabular">BESS-01</span>,{' '}
            <span className="text-[#A9927D] font-mono-tabular">Inverter</span>,{' '}
            <span className="text-[#A9927D] font-mono-tabular">Work Orders</span>, or{' '}
            <span className="text-[#A9927D] font-mono-tabular">Reports</span>.
          </div>
        ) : results.length === 0 ? (
          <div className="rounded-xl p-5 bg-[#0A0908] border border-[#5E503F]/45 text-xs text-[#8A7A68] text-center">
            No matching modules, equipment, or operational records.
          </div>
        ) : (
          <div className="rounded-xl bg-[#0A0908] border border-[#5E503F]/50 divide-y divide-[#5E503F]/35 overflow-hidden">
            {results.map((res) => (
              <button
                key={res.id}
                type="button"
                onClick={() => {
                  res.action();
                  onClose();
                }}
                className="w-full min-h-[52px] text-left px-4 py-3 hover:bg-[#181412] transition-colors cursor-pointer flex items-center justify-between gap-3 ff-press"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-mono-tabular text-[10px] text-[#D96B7D] font-semibold">
                      {res.kind}
                    </span>
                    <span className="text-xs font-medium text-[#F2F4F3] truncate">{res.title}</span>
                  </div>
                  <p className="text-[11px] text-[#8A7A68] truncate mt-0.5">{res.subtitle}</p>
                </div>
                <ArrowUpRight className="w-4 h-4 text-[#8A7A68] shrink-0" />
              </button>
            ))}
          </div>
        )}
      </div>
    </ModalDialog>
  );
};
