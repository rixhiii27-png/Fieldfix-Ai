import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowUpRight, Menu, X } from 'lucide-react';
import { ModuleId } from '../../types/fieldfix';

interface SiteNavbarProps {
  activeSection: string;
  onScrollToSection: (sectionId: string) => void;
  onNavigateModule: (mod: ModuleId) => void;
}

const NAV_LINKS = [
  { id: 'overview', label: 'Platform' },
  { id: 'workflow-section', label: 'Workflow' },
  { id: 'ai-intelligence', label: 'AI Agents' },
  { id: 'digital-twin', label: 'Digital Twin' },
  { id: 'reports-preview', label: 'Reports' },
];

export const SiteNavbar: React.FC<SiteNavbarProps> = ({
  activeSection,
  onScrollToSection,
  onNavigateModule,
}) => {
  const [scrolled, setScrolled] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => {
      setScrolled(window.scrollY > 36);
    };
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const handleLinkClick = (id: string) => {
    setMobileOpen(false);
    onScrollToSection(id);
  };

  return (
    <>
      <header
        className={`fixed top-0 inset-x-0 z-50 transition-colors duration-200 no-print ${
          scrolled
            ? 'bg-[#0A0908]/95 border-b border-[#5E503F]/55'
            : 'bg-gradient-to-b from-[#0A0908]/90 to-transparent border-b border-transparent'
        }`}
      >
        <div className="max-w-[1400px] mx-auto px-5 sm:px-8 lg:px-10 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single-line Brand Wordmark */}
          <button
            type="button"
            onClick={() => handleLinkClick('overview')}
            className="flex items-center gap-2.5 text-left whitespace-nowrap shrink-0 cursor-pointer"
          >
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              aria-hidden="true"
              className="text-[#A9927D]"
            >
              <path
                d="M3 12L12 3L21 12L12 21L3 12Z"
                stroke="currentColor"
                strokeWidth="1.75"
              />
              <path d="M9 12L12 9L15 12L12 15L9 12Z" fill="#49111C" stroke="#A9927D" strokeWidth="1" />
            </svg>
            <span className="font-display text-sm sm:text-base font-bold tracking-[0.14em] text-[#F2F4F3] whitespace-nowrap shrink-0">
              FIELDFIX AI
            </span>
          </button>

          {/* Zone 2: 5 Clean Single-Line Nav Links */}
          <nav
            aria-label="Primary website sections"
            className="hidden md:flex items-center gap-7 text-xs font-medium tracking-[0.06em] text-[#A9927D]"
          >
            {NAV_LINKS.map((link) => (
              <button
                key={link.id}
                type="button"
                onClick={() => handleLinkClick(link.id)}
                data-active={activeSection === link.id}
                className={`ff-nav-link whitespace-nowrap shrink-0 py-1 transition-colors cursor-pointer ${
                  activeSection === link.id
                    ? 'text-[#F2F4F3] font-semibold'
                    : 'hover:text-[#F2F4F3]'
                }`}
              >
                {link.label}
              </button>
            ))}
          </nav>

          {/* Zone 3: Single Primary Action */}
          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => onNavigateModule('command')}
              className="hidden sm:inline-flex items-center gap-2 px-4 py-2 rounded ff-btn-primary text-xs font-semibold tracking-wide whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>Launch Platform</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() => setMobileOpen((v) => !v)}
              className="md:hidden w-11 h-11 rounded flex items-center justify-center border border-[#5E503F]/70 bg-[#12100E] text-[#F2F4F3] cursor-pointer"
              aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={mobileOpen}
            >
              {mobileOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Drawer */}
      <AnimatePresence>
        {mobileOpen && (
          <motion.div
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="fixed inset-x-0 top-16 z-40 md:hidden bg-[#0A0908] border-b border-[#5E503F]/70 px-5 py-5 space-y-4 no-print shadow-2xl"
          >
            <nav className="flex flex-col">
              {NAV_LINKS.map((link) => (
                <button
                  key={link.id}
                  type="button"
                  onClick={() => handleLinkClick(link.id)}
                  className={`py-3 text-left text-sm font-display border-b border-[#5E503F]/40 transition-colors cursor-pointer ${
                    activeSection === link.id ? 'text-[#F2F4F3] font-semibold' : 'text-[#A9927D]'
                  }`}
                >
                  {link.label}
                </button>
              ))}
            </nav>

            <button
              type="button"
              onClick={() => {
                setMobileOpen(false);
                onNavigateModule('command');
              }}
              className="w-full flex items-center justify-between px-4 py-3 rounded ff-btn-primary text-xs font-semibold tracking-wide cursor-pointer min-h-[44px]"
            >
              <span>Launch Platform</span>
              <ArrowUpRight className="w-4 h-4" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
};
