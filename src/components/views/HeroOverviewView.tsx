import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import Lenis from 'lenis';
import { ArrowDown, ArrowUpRight, ChevronsDown } from 'lucide-react';
import { EnergySiteHero3D } from '../three/EnergySiteHero3D';
import { SiteNavbar } from '../layout/SiteNavbar';
import { ScrollDepthHeadline } from '../motion/ScrollDepthHeadline';
import { FiveAgentsTopologySection } from '../landing/FiveAgentsTopologySection';
import { DigitalTwinShowcaseSection } from '../landing/DigitalTwinShowcaseSection';
import { MultimodalAndModulesSection } from '../landing/MultimodalAndModulesSection';
import {
  EquipmentAsset,
  ModuleId,
  SimulationScenarioId,
} from '../../types/fieldfix';

gsap.registerPlugin(ScrollTrigger);

interface HeroOverviewViewProps {
  assets: EquipmentAsset[];
  activeAnomalyCount: number;
  openWorkOrderCount: number;
  selectedAssetId: string;
  selectedComponentId: string;
  activeScenario: SimulationScenarioId;
  onSelectAsset: (assetId: string) => void;
  onSelectComponent: (componentId: string) => void;
  onSelectScenario: (scenarioId: SimulationScenarioId) => void;
  onNavigate: (mod: ModuleId) => void;
  onInspectAsset3D: (assetId: string) => void;
  onInvestigateWithAgent: (assetId: string, componentId: string) => void;
}

const PROBLEM_POINTS = [
  {
    num: '01',
    title: 'Undetected equipment degradation',
    detail:
      'Cell voltage drift, inverter heatsink buildup, and shaded PV string asymmetry evolve quietly before tripping protective relays.',
  },
  {
    num: '02',
    title: 'Reactive field inspections',
    detail:
      'Operations teams discover faults only after output drops or safety lockouts halt a storage bank, forcing emergency dispatches.',
  },
  {
    num: '03',
    title: 'Complex fault diagnosis',
    detail:
      'Real symptoms span visual cues, acoustic recordings, inverter fault codes, and battery thermal curves rarely unified in one workspace.',
  },
  {
    num: '04',
    title: 'Unexpected downtime',
    detail:
      'Unscheduled outages across solar strings and LFP storage cabinets directly reduce energy yield and site dispatch reliability.',
  },
  {
    num: '05',
    title: 'Fragmented technical information',
    detail:
      'OEM manuals, escalation limits, prior maintenance records, and live telemetry remain scattered across disconnected systems.',
  },
];

const SEVEN_STEPS = [
  {
    num: '01',
    title: 'Collect Equipment Information',
    detail:
      'Capture Solar PV string profiles, inverter thermal readouts, LFP BMS cell metrics, and manual field observations.',
  },
  {
    num: '02',
    title: 'Process Incoming Data',
    detail:
      'Normalize schemas, validate units, and stamp transparent source provenance across simulated, manual, and hardware payloads.',
  },
  {
    num: '03',
    title: 'Analyse Equipment Conditions',
    detail:
      'Evaluate rolling thermal slopes, cell voltage delta spreads, cooling airflow RPM, and string-to-string generation balance.',
  },
  {
    num: '04',
    title: 'Identify Possible Faults',
    detail:
      'Surface deterministic anomaly alerts early using explicit engineering rules and clearly labeled illustrative thresholds.',
  },
  {
    num: '05',
    title: 'Generate Diagnostic Insights',
    detail:
      'Combine equipment photos, acoustic transcripts, error logs, and semantic RAG excerpts into structured, verifiable evidence.',
  },
  {
    num: '06',
    title: 'Guide the Technician',
    detail:
      'Present non-intrusive visual checks, missing-data indicators, and strict high-voltage escalation boundaries.',
  },
  {
    num: '07',
    title: 'Recommend Preventive Maintenance',
    detail:
      'Draft human-approved work orders, track inspection checklists, and export printable audit-ready maintenance reports.',
  },
];

const STORY_PHASES = [
  {
    id: 'see',
    word: 'SEE.',
    eyebrow: '01 · Solar PV Array & String Balance',
    metricLabel: 'Target Signals',
    metricValue: 'String A/B Current · Irradiance · Surface Yield',
    caption:
      'Detect string current drop and thermal asymmetry across bifacial arrays long before inverter output collapses.',
  },
  {
    id: 'understand',
    word: 'UNDERSTAND.',
    eyebrow: '02 · String Inverter & Multimodal RAG',
    metricLabel: 'Diagnostic Grounding',
    metricValue: 'IGBT Heatsink · Fault Codes · Indexed Manuals',
    caption:
      'Correlate IGBT thermal trends, field photographs, audio notes, and error codes directly against retrieved documentation.',
  },
  {
    id: 'act',
    word: 'ACT.',
    eyebrow: '03 · LFP BMS & Approved Maintenance',
    metricLabel: 'Human-in-the-Loop',
    metricValue: 'Cell ΔV · Fan RPM · Escalation Work Orders',
    caption:
      'Catch early rack imbalance and cooling degradation, triggering human-approved preventive work orders safely.',
  },
];

export const HeroOverviewView: React.FC<HeroOverviewViewProps> = ({
  assets,
  activeAnomalyCount,
  openWorkOrderCount,
  selectedAssetId,
  selectedComponentId,
  activeScenario,
  onSelectAsset,
  onSelectComponent,
  onSelectScenario,
  onNavigate,
  onInspectAsset3D,
  onInvestigateWithAgent,
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const workflowRailRef = useRef<HTMLDivElement | null>(null);
  const workflowSpineRef = useRef<HTMLDivElement | null>(null);

  const [activeSection, setActiveSection] = useState<string>('overview');
  const [storyPhase, setStoryPhase] = useState<number>(0);
  const [isDesktopLg, setIsDesktopLg] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );

  useEffect(() => {
    const mq = window.matchMedia('(min-width: 1024px)');
    const update = () => setIsDesktopLg(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  // Smooth Lenis scrolling on desktop when reduced motion is not requested
  useEffect(() => {
    const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const isTouch = window.matchMedia('(pointer: coarse)').matches;
    if (prefersReduced || isTouch || window.innerWidth < 1024) return;

    const lenis = new Lenis({
      duration: 1.05,
      smoothWheel: true,
    });

    lenis.on('scroll', ScrollTrigger.update);
    const rafTick = (time: number) => {
      lenis.raf(time * 1000);
    };
    gsap.ticker.add(rafTick);
    gsap.ticker.lagSmoothing(0);

    return () => {
      gsap.ticker.remove(rafTick);
      lenis.destroy();
    };
  }, []);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const isMobile = window.innerWidth < 768;

    const ctx = gsap.context(() => {
      if (!prefersReduced) {
        const heroTl = gsap.timeline({ defaults: { ease: 'power3.out' } });
        heroTl
          .fromTo(
            '[data-hero-word]',
            {
              opacity: 0,
              y: isMobile ? 16 : 26,
              z: isMobile ? 0 : -55,
              rotateX: isMobile ? 0 : 12,
            },
            {
              opacity: 1,
              y: 0,
              z: 0,
              rotateX: 0,
              duration: 0.58,
              stagger: 0.04,
              clearProps: 'transform',
            }
          )
          .fromTo(
            '[data-hero-copy]',
            { opacity: 0, y: 12 },
            { opacity: 1, y: 0, duration: 0.44, stagger: 0.05, clearProps: 'transform' },
            '-=0.28'
          );

        root.querySelectorAll<HTMLElement>('[data-problem-row]').forEach((row) => {
          gsap.fromTo(
            row,
            { opacity: 0, y: 18 },
            {
              opacity: 1,
              y: 0,
              duration: 0.48,
              ease: 'power2.out',
              clearProps: 'transform',
              scrollTrigger: {
                trigger: row,
                start: 'top 93%',
                once: true,
              },
            }
          );
        });

        if (workflowRailRef.current && workflowSpineRef.current) {
          gsap.fromTo(
            workflowSpineRef.current,
            { scaleY: 0 },
            {
              scaleY: 1,
              ease: 'none',
              scrollTrigger: {
                trigger: workflowRailRef.current,
                start: 'top 78%',
                end: 'bottom 72%',
                scrub: 0.4,
              },
            }
          );
        }

        root.querySelectorAll<HTMLElement>('[data-workflow-step]').forEach((stepEl) => {
          gsap.fromTo(
            stepEl,
            { opacity: 0, y: 16 },
            {
              opacity: 1,
              y: 0,
              duration: 0.46,
              ease: 'power2.out',
              clearProps: 'transform,opacity',
              scrollTrigger: {
                trigger: stepEl,
                start: 'top 93%',
                once: true,
              },
            }
          );
        });
      }
    }, root);

    let active = true;
    document.fonts?.ready.then(() => {
      if (active) ScrollTrigger.refresh();
    });

    return () => {
      active = false;
      ctx.revert();
    };
  }, []);

  useEffect(() => {
    const ids = ['overview', 'workflow-section', 'ai-intelligence', 'digital-twin', 'reports-preview'];
    const elements = ids
      .map((id) => document.getElementById(id))
      .filter((el): el is HTMLElement => Boolean(el));

    if (elements.length === 0) return;

    const obs = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setActiveSection(entry.target.id);
          }
        }
      },
      { rootMargin: '-35% 0px -45% 0px', threshold: 0.05 }
    );

    elements.forEach((el) => obs.observe(el));
    return () => obs.disconnect();
  }, []);

  const handleScrollToSection = (sectionId: string) => {
    const target = document.getElementById(sectionId);
    if (!target) return;
    const top = target.getBoundingClientRect().top + window.scrollY - 64;
    window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
  };

  const bms = assets.find((a) => a.id === 'bess-01');
  const inv = assets.find((a) => a.id === 'inv-04');
  const currentPhase = STORY_PHASES[storyPhase] || STORY_PHASES[0];

  return (
    <div ref={rootRef} className="w-full min-h-screen bg-[#0A0908] text-[#F2F4F3]">
      <SiteNavbar
        activeSection={activeSection}
        onScrollToSection={handleScrollToSection}
        onNavigateModule={onNavigate}
      />

      {/* ================================================================= */}
      {/* SECTION 1 — EDITORIAL HERO + ARCHITECTURAL 3D INSTALLATION STAGE   */}
      {/* ================================================================= */}
      <section
        id="overview"
        className="relative isolate w-full overflow-hidden bg-[#0A0908] ff-grid-surface pt-16 lg:min-h-[90vh] flex flex-col justify-between border-b border-[#5E503F]/45"
      >
        {/* DESKTOP RIGHT-HAND 3D STAGE (Explicitly isolated layers: z-0 backdrop -> z-[2] WebGL -> z-10 foreground) */}
        {isDesktopLg && (
          <div className="absolute inset-y-0 left-[37%] right-0 z-[2] pointer-events-none">
            {/* Subtle architectural typography behind the 3D model, physically occluded wherever opaque 3D geometry renders */}
            <div
              aria-hidden="true"
              className="pointer-events-none select-none absolute inset-x-6 top-[16%] z-0 flex justify-between items-start opacity-45"
            >
              <span className="font-mono-tabular text-[10px] uppercase tracking-[0.22em] text-[#5E503F]">
                SITE TELEMETRY · 3D ASSET TOPOLOGY
              </span>
            </div>

            <div className="relative z-[2] w-full h-full">
              <EnergySiteHero3D hasActiveAlert={activeAnomalyCount > 0} />
            </div>

            <div className="pointer-events-none absolute inset-y-0 left-0 w-24 z-[3] bg-gradient-to-r from-[#0A0908] to-transparent" />
            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-28 z-[3] bg-gradient-to-t from-[#0A0908] via-[#0A0908]/60 to-transparent" />

            {/* Architectural Hairline Callout in Open Upper-Right Margin (Clear of 3D BMS silhouette) */}
            <div className="pointer-events-none absolute right-8 xl:right-12 top-16 z-[4] text-left space-y-1 border-l border-[#5E503F]/75 pl-3.5">
              <div className="font-mono-tabular text-[10px] tracking-[0.16em] text-[#D96B7D]">01</div>
              <div className="text-xs font-medium text-[#F2F4F3] leading-snug">
                Utility Solar PV &amp; LFP BESS
              </div>
              <div className="text-[11px] text-[#A9927D]">Real-Time Twin Synchronized</div>
            </div>
          </div>
        )}

        {/* MOBILE / TABLET DEDICATED 3D STAGE (Only mounted below lg breakpoint — single WebGL context) */}
        {!isDesktopLg && (
          <div className="relative isolate w-full h-[250px] sm:h-[320px] border-b border-[#5E503F]/45 bg-[#0A0908] ff-grid-surface overflow-hidden">
            <div className="relative z-[2] w-full h-full">
              <EnergySiteHero3D hasActiveAlert={activeAnomalyCount > 0} />
            </div>
            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-12 z-[3] bg-gradient-to-t from-[#0A0908] to-transparent" />
          </div>
        )}

        {/* HERO EDITORIAL CONTENT (Left Column — Clear Negative Space, Zero Collision with 3D Stage) */}
        <div className="relative z-10 max-w-[1400px] w-full mx-auto px-5 sm:px-8 lg:px-10 py-8 sm:py-12 lg:py-16 lg:min-h-[calc(90vh-64px)] flex flex-col justify-between gap-10">
          <div className="max-w-xl lg:max-w-[43%] space-y-6 lg:pt-8">
            <div
              data-hero-copy
              className="font-mono-tabular text-[11px] sm:text-xs tracking-[0.16em] uppercase text-[#D96B7D]"
            >
              FieldFix AI · Solar PV &amp; LFP BMS Intelligence
            </div>

            <div className={isDesktopLg ? 'perspective-[1100px]' : ''}>
              <h1 className="font-display font-extrabold tracking-[-0.03em] leading-[0.98] text-[clamp(2.2rem,4.4vw,4.35rem)] text-[#F2F4F3]">
                {['INTELLIGENCE', 'FOR THE ENERGY', 'THAT MOVES US.'].map((line, lIdx) => (
                  <span key={lIdx} className="block">
                    {line.split(' ').map((word, wIdx) => (
                      <span
                        key={`${lIdx}-${wIdx}`}
                        data-hero-word
                        className={`inline-block mr-[0.22em] last:mr-0 ${
                          word === 'ENERGY' ? 'text-[#A9927D]' : 'text-[#F2F4F3]'
                        }`}
                      >
                        {word}
                      </span>
                    ))}
                  </span>
                ))}
              </h1>
            </div>

            <p
              data-hero-copy
              className="text-sm sm:text-base lg:text-[17px] text-[#A9927D] max-w-lg leading-relaxed"
            >
              Predict. Diagnose. Maintain. One intelligent platform for the next generation of energy
              infrastructure.
            </p>

            {/* Primary & Secondary CTAs */}
            <div data-hero-copy className="flex flex-wrap items-center gap-3.5 pt-1">
              <button
                type="button"
                onClick={() => onNavigate('command')}
                className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded ff-btn-primary text-xs font-semibold tracking-wide cursor-pointer min-h-[44px]"
              >
                <span>Explore the Platform</span>
                <ArrowUpRight className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => handleScrollToSection('problem-story')}
                className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded ff-btn-secondary text-xs font-semibold tracking-wide cursor-pointer min-h-[44px]"
              >
                <span>See How It Works</span>
                <ArrowDown className="w-3.5 h-3.5 text-[#A9927D]" />
              </button>
            </div>
          </div>

          {/* Bottom Study / Live Telemetry Metadata Row (Unboxed, Clear Contrast Above Floor) */}
          <div
            data-hero-copy
            className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-t border-[#5E503F]/50 pt-5 bg-[#0A0908]/85 lg:bg-transparent"
          >
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2 font-mono-tabular text-xs">
              <div>
                <span className="block text-[10px] uppercase tracking-wider text-[#8A7A68]">
                  BESS-01 Thermal
                </span>
                <span className="text-[#F2F4F3] font-semibold">
                  {bms ? `${bms.latest.tempC.toFixed(1)} °C` : '—'}
                </span>
              </div>
              <span className="text-[#5E503F]" aria-hidden="true">
                |
              </span>
              <div>
                <span className="block text-[10px] uppercase tracking-wider text-[#8A7A68]">
                  INV-04 Output
                </span>
                <span className="text-[#A9927D] font-semibold">
                  {inv ? `${inv.latest.powerKw.toFixed(1)} kW` : '—'}
                </span>
              </div>
              <span className="text-[#5E503F]" aria-hidden="true">
                |
              </span>
              <div>
                <span className="block text-[10px] uppercase tracking-wider text-[#8A7A68]">
                  Fleet Condition
                </span>
                <span className={activeAnomalyCount > 0 ? 'text-[#E07A86] font-semibold' : 'text-[#6B9E78] font-semibold'}>
                  {activeAnomalyCount > 0 ? `${activeAnomalyCount} Active Alert(s)` : 'Nominal'}
                </span>
              </div>
              <span className="text-[#5E503F] hidden sm:inline" aria-hidden="true">
                |
              </span>
              <div className="hidden sm:block">
                <span className="block text-[10px] uppercase tracking-wider text-[#8A7A68]">
                  Data Provenance
                </span>
                <span className="text-[#A9927D]">Simulated Telemetry</span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => handleScrollToSection('energy-evolving')}
              className="hidden lg:inline-flex items-center gap-1.5 text-xs text-[#A9927D] hover:text-[#F2F4F3] transition-colors cursor-pointer"
            >
              <span>Scroll to explore</span>
              <ChevronsDown className="w-3.5 h-3.5 text-[#D96B7D]" />
            </button>
          </div>
        </div>
      </section>

      {/* ================================================================= */}
      {/* SCROLL STATEMENT 1 — "ENERGY IS EVOLVING."                        */}
      {/* ================================================================= */}
      <section
        id="energy-evolving"
        className="py-14 sm:py-20 bg-[#0A0908] ff-grid-surface border-b border-[#5E503F]/45"
      >
        <div className="max-w-[1400px] mx-auto px-5 sm:px-8 lg:px-10 text-center space-y-3">
          <div className="font-mono-tabular text-[11px] sm:text-xs tracking-[0.18em] uppercase text-[#A9927D]">
            Smarter Monitoring · Intelligent Maintenance · Better Reliability
          </div>
          <ScrollDepthHeadline
            lines={['ENERGY IS EVOLVING.']}
            variant="emerge"
            align="center"
            taupeWords={['ENERGY']}
            burgundyWords={['EVOLVING.']}
            className="text-[clamp(2rem,5.8vw,4.5rem)]"
          />
        </div>
      </section>

      {/* ================================================================= */}
      {/* SECTION 2 — THE PROBLEM (ASYMMETRIC EDITORIAL LAYOUT)             */}
      {/* ================================================================= */}
      <section
        id="problem-story"
        className="py-16 sm:py-24 bg-[#12100E] border-b border-[#5E503F]/45"
      >
        <div className="max-w-[1400px] mx-auto px-5 sm:px-8 lg:px-10">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-14 items-start">
            <div className="lg:col-span-5 lg:sticky lg:top-24 space-y-4">
              <div className="flex items-center gap-3 font-mono-tabular text-xs tracking-[0.16em] uppercase text-[#D96B7D]">
                <span>01</span>
                <span className="w-6 h-px bg-[#5E503F]" />
                <span>The Operational Challenge</span>
              </div>

              <ScrollDepthHeadline
                lines={['THE ENERGY FUTURE', 'NEEDS INTELLIGENT', 'PROTECTION.']}
                variant="editorial-reveal"
                taupeWords={['ENERGY']}
                burgundyWords={['INTELLIGENT']}
                className="text-[clamp(1.75rem,3.6vw,3rem)]"
              />

              <p className="text-sm sm:text-base text-[#A9927D] leading-relaxed max-w-md">
                Modern solar arrays and high-density LFP battery systems operate under continuous
                thermal and electrical stress. Reactive maintenance catches failures only after
                energy output is already lost.
              </p>
            </div>

            <div className="lg:col-span-7 divide-y divide-[#5E503F]/45 border-y border-[#5E503F]/45">
              {PROBLEM_POINTS.map((item) => (
                <div
                  key={item.num}
                  data-problem-row
                  className="py-5 sm:py-6 grid grid-cols-1 sm:grid-cols-12 gap-2 sm:gap-5 items-baseline"
                >
                  <div className="sm:col-span-2 font-mono-tabular text-xs font-semibold text-[#D96B7D]">
                    {item.num}
                  </div>
                  <div className="sm:col-span-10 space-y-1.5">
                    <h3 className="font-display text-lg sm:text-xl font-bold text-[#F2F4F3]">
                      {item.title}
                    </h3>
                    <p className="text-sm text-[#A9927D] leading-relaxed max-w-xl">
                      {item.detail}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* ================================================================= */}
      {/* SCROLL STATEMENT 2 — "FAILURE SHOULD NOT BE A SURPRISE."          */}
      {/* ================================================================= */}
      <section className="py-14 sm:py-20 bg-[#0A0908] border-b border-[#5E503F]/45">
        <div className="max-w-[1400px] mx-auto px-5 sm:px-8 lg:px-10">
          <ScrollDepthHeadline
            lines={['FAILURE SHOULD NOT', 'BE A SURPRISE.']}
            variant="tilt-rise"
            taupeWords={['NOT']}
            burgundyWords={['SURPRISE.']}
            className="text-[clamp(1.9rem,5.2vw,4.15rem)]"
          />
        </div>
      </section>

      {/* ================================================================= */}
      {/* SECTION 3 — THE 7-STEP END-TO-END SOLUTION WORKFLOW               */}
      {/* ================================================================= */}
      <section
        id="workflow-section"
        className="py-16 sm:py-24 bg-[#12100E] ff-grid-subtle border-b border-[#5E503F]/45"
      >
        <div className="max-w-[1400px] mx-auto px-5 sm:px-8 lg:px-10 space-y-12">
          <div className="max-w-3xl space-y-4">
            <div className="flex items-center gap-3 font-mono-tabular text-xs tracking-[0.16em] uppercase text-[#A9927D]">
              <span>02</span>
              <span className="w-6 h-px bg-[#5E503F]" />
              <span>Seven-Step Maintenance Workflow</span>
            </div>

            <ScrollDepthHeadline
              lines={['FROM DETECTION', 'TO MAINTENANCE.']}
              variant="editorial-reveal"
              taupeWords={['DETECTION']}
              burgundyWords={['MAINTENANCE.']}
              className="text-[clamp(1.75rem,3.8vw,3.15rem)]"
            />
          </div>

          <div ref={workflowRailRef} className="relative pl-7 sm:pl-12 max-w-5xl">
            <div className="absolute left-2 sm:left-3.5 top-2 bottom-2 w-px bg-[#5E503F]/50" />
            <div
              ref={workflowSpineRef}
              className="absolute left-2 sm:left-3.5 top-2 bottom-2 w-[2px] bg-[#7A2334] origin-top"
            />

            <div className="space-y-6 sm:space-y-7">
              {SEVEN_STEPS.map((step) => (
                <div
                  key={step.num}
                  data-workflow-step
                  className="relative grid grid-cols-1 md:grid-cols-12 gap-2 md:gap-6 items-baseline pb-6 border-b border-[#5E503F]/40 last:border-b-0 last:pb-0"
                >
                  <span
                    aria-hidden="true"
                    className="absolute -left-[25px] sm:-left-[39px] top-1.5 w-2.5 h-2.5 bg-[#12100E] border-2 border-[#A9927D]"
                  />

                  <div className="md:col-span-2 font-mono-tabular text-xs tracking-[0.12em] uppercase text-[#D96B7D]">
                    Step {step.num}
                  </div>
                  <div className="md:col-span-4">
                    <h3 className="font-display text-base sm:text-lg font-bold text-[#F2F4F3]">
                      {step.title}
                    </h3>
                  </div>
                  <div className="md:col-span-6">
                    <p className="text-sm text-[#A9927D] leading-relaxed">{step.detail}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* ================================================================= */}
      {/* SECTION 4 — PREDICTIVE LENS: SEE BEYOND THE SIGNAL                */}
      {/* ================================================================= */}
      <section className="py-16 sm:py-24 bg-[#0A0908] ff-grid-surface border-b border-[#5E503F]/45">
        <div className="max-w-[1400px] mx-auto px-5 sm:px-8 lg:px-10 space-y-10">
          <div className="max-w-4xl space-y-4">
            <div className="flex items-center gap-3 font-mono-tabular text-xs tracking-[0.16em] uppercase text-[#A9927D]">
              <span>03</span>
              <span className="w-6 h-px bg-[#5E503F]" />
              <span>Continuous Predictive Lens</span>
            </div>

            <ScrollDepthHeadline
              lines={['SEE BEYOND', 'THE SIGNAL.']}
              variant="emerge"
              taupeWords={['BEYOND']}
              burgundyWords={['SIGNAL.']}
              className="text-[clamp(1.75rem,4vw,3.35rem)]"
            />
            <p className="text-sm sm:text-base text-[#A9927D] max-w-2xl">
              Intelligence starts before the breakdown.
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
            <div className="lg:col-span-5 flex flex-col gap-2.5">
              {STORY_PHASES.map((phase, idx) => {
                const isActive = idx === storyPhase;
                return (
                  <button
                    key={phase.id}
                    type="button"
                    onClick={() => setStoryPhase(idx)}
                    className={`w-full text-left px-5 py-4 rounded-lg border transition-colors cursor-pointer flex items-center justify-between ${
                      isActive
                        ? 'bg-[#49111C] border-[#A9927D] text-[#F2F4F3]'
                        : 'bg-[#12100E] border-[#5E503F]/55 text-[#A9927D] hover:border-[#A9927D] hover:text-[#F2F4F3]'
                    }`}
                  >
                    <span className="font-display font-bold tracking-tight text-2xl sm:text-3xl">
                      {phase.word}
                    </span>
                    <span
                      className={`font-mono-tabular text-xs ${
                        isActive ? 'text-[#F2F4F3]' : 'text-[#8A7A68]'
                      }`}
                    >
                      0{idx + 1}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="lg:col-span-7 rounded-lg border border-[#5E503F]/60 bg-[#12100E] p-6 sm:p-8 flex flex-col justify-between gap-6">
              <div className="space-y-3">
                <div className="font-mono-tabular text-xs uppercase tracking-[0.14em] text-[#D96B7D]">
                  {currentPhase.eyebrow}
                </div>
                <ScrollDepthHeadline
                  lines={['SEE. UNDERSTAND. ACT.']}
                  variant="sequential"
                  taupeWords={['SEE.', 'ACT.']}
                  burgundyWords={['UNDERSTAND.']}
                  className="text-[clamp(1.35rem,2.6vw,2rem)]"
                />
                <p className="text-sm sm:text-base text-[#A9927D] leading-relaxed max-w-2xl pt-1">
                  {currentPhase.caption}
                </p>
              </div>

              <div className="border-t border-[#5E503F]/45 pt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2 font-mono-tabular text-xs">
                <span className="text-[#8A7A68] uppercase">{currentPhase.metricLabel}</span>
                <span className="text-[#F2F4F3]">{currentPhase.metricValue}</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ================================================================= */}
      {/* SECTION 5 — FIVE AGENTS. ONE INTELLIGENT WORKFLOW.                */}
      {/* ================================================================= */}
      <FiveAgentsTopologySection onNavigate={onNavigate} />

      {/* ================================================================= */}
      {/* SECTION 6 — INTERACTIVE 3D DIGITAL TWIN SHOWCASE                  */}
      {/* ================================================================= */}
      <DigitalTwinShowcaseSection
        assets={assets}
        selectedAssetId={selectedAssetId}
        selectedComponentId={selectedComponentId}
        activeScenario={activeScenario}
        onSelectAsset={onSelectAsset}
        onSelectComponent={onSelectComponent}
        onSelectScenario={onSelectScenario}
        onOpenMonitoringModule={onInspectAsset3D}
        onInvestigateWithAgent={onInvestigateWithAgent}
      />

      {/* ================================================================= */}
      {/* SECTIONS 7–12 — MULTIMODAL, RAG, WORK ORDERS, REPORTS & FOOTER    */}
      {/* ================================================================= */}
      <MultimodalAndModulesSection
        assets={assets}
        activeAnomalyCount={activeAnomalyCount}
        openWorkOrderCount={openWorkOrderCount}
        onNavigate={onNavigate}
        onInspectAsset3D={onInspectAsset3D}
      />
    </div>
  );
};
