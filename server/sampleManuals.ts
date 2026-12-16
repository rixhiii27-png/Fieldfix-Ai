export interface SeedManual {
  id: string;
  title: string;
  category: 'solar_inverter' | 'bms_service' | 'safety_reference';
  sourceType: 'sample_demo';
  disclaimer: string;
  content: string;
}

export const SAMPLE_MANUALS: SeedManual[] = [
  {
    id: 'sample-bms-guide',
    title: 'Sample Demonstration Reference — LFP BMS Cabinet Monitoring & Diagnostics',
    category: 'bms_service',
    sourceType: 'sample_demo',
    disclaimer:
      'SAMPLE DEMONSTRATION CONTENT ONLY — Illustrative hackathon dataset, not an official OEM battery manual.',
    content: `# Section 1: LFP Rack Thermal Monitoring Overview (Sample Reference)
This demonstration reference describes non-invasive monitoring indicators for stationary Lithium Iron Phosphate (LFP) Battery Monitoring System (BMS) cabinets.
Illustrative thermal monitoring bands used in this prototype:
- Normal operating rack range: 24 °C to 45 °C under balanced airflow.
- Advisory temperature drift: >= 48 °C or sustained rise exceeding +1.5 °C/min.
- Critical thermal alert: >= 58 °C on any rack module sensor.
When an elevated rack temperature alert occurs, operators must NOT open live high-voltage battery modules. Instead, verify enclosure intake airflow externally, log telemetry trends, keep personnel clear of the cabinet perimeter, and escalate immediately to authorized BESS commissioning engineers following site emergency protocols.

# Section 2: Cell Voltage Divergence (Delta-V) Indicators (Sample Reference)
Cell voltage spread (Delta-V) represents the difference between the highest and lowest series cell group voltages inside a rack module.
- Illustrative normal spread: 8 mV to 35 mV during steady discharge.
- Illustrative advisory imbalance: >= 45 mV sustained divergence.
- Illustrative critical imbalance: >= 80 mV sustained divergence.
Common non-destructive hypotheses include passive balancing lag, aged cell impedance drift, or localized thermal gradient on a specific rack module. Any cell balancing override or module replacement requires authorized OEM service personnel and documented site lockout procedures.

# Section 3: Cabinet Cooling & HVAC Airflow Indicators (Sample Reference)
Active forced-air cooling maintains thermal uniformity across stacked LFP rack modules.
- Illustrative nominal blower speed: 1,800 RPM to 2,800 RPM.
- Illustrative cooling degradation warning: blower RPM below 1,450 RPM concurrent with rising cabinet ambient temperature.
Possible explanations include clogged external intake filters, fan bearing wear (often accompanied by mechanical whirring or scraping acoustics), or fan controller fault signals. Field operators should record external acoustic observations and intake temperature deltas without bypassing cabinet interlocks.`,
  },
  {
    id: 'sample-solar-inverter',
    title: 'Sample Demonstration Reference — Solar String Inverter & PV Array Diagnostics',
    category: 'solar_inverter',
    sourceType: 'sample_demo',
    disclaimer:
      'SAMPLE DEMONSTRATION CONTENT ONLY — Illustrative hackathon dataset, not an official inverter manufacturer manual.',
    content: `# Section 1: String Inverter Thermal Derating & IGBT Monitoring (Sample Reference)
Utility and commercial solar string inverters monitor insulated-gate bipolar transistor (IGBT) heatsink temperatures to protect power electronics.
- Illustrative nominal heatsink range: 40 °C to 72 °C at rated solar irradiance.
- Illustrative advisory temperature: >= 74 °C (automatic output derating may begin).
- Illustrative critical thermal fault (Sample Code E-305): >= 85 °C.
Possible contributing factors include blocked exterior cooling shrouds, failing heatsink blowers, or elevated ambient enclosure heat. Operators should capture inverter display fault codes, record audible fan noises from a safe distance, and submit a maintenance escalation ticket for certified solar electrical technicians.

# Section 2: PV String Current Asymmetry & Yield Drop (Sample Reference)
Comparing parallel bifacial PV strings (e.g., String A vs. String B) under uniform solar irradiance provides rapid early detection of array underperformance.
- Illustrative normal string variance: <= 10% between matched strings.
- Illustrative asymmetry alert: >= 24% drop on one string relative to adjacent reference strings.
Potential non-hazardous causes include heavy localized soiling, partial shading from debris or vegetation, tracker misalignment, or string-level combiner trip events. Safe field checks include visual perimeter inspection of panel surfaces and shading obstructions from ground level before dispatching certified electrical staff.

# Section 3: Illustrative Inverter Fault Codes (Sample Reference)
- Sample Code E-305: IGBT Heatsink Over-Temperature Derating. Action: Log ambient temperature, observe exterior airflow obstruction from safe distance, escalate to qualified electrical personnel.
- Sample Code E-402: DC Bus Insulation / Ground Fault Advisory. Action: Keep clear of DC combiner boxes and conduits; do not touch exposed metal frames; notify authorized site electrical supervisor immediately.
- Sample Code E-510: AC Grid Synchronization / Frequency Deviation. Action: Verify grid utility status and log timestamped telemetry snapshot for O&M engineering review.`,
  },
  {
    id: 'sample-safety-escalation',
    title: 'Sample Demonstration Reference — Solar & BESS Site Safety & Escalation Protocol',
    category: 'safety_reference',
    sourceType: 'sample_demo',
    disclaimer:
      'SAMPLE DEMONSTRATION CONTENT ONLY — Illustrative site safety escalation outline, NOT an official NFPA/IEEE/OSHA standard.',
    content: `# Section 1: Non-Hazardous Field Assessment Boundaries (Sample Reference)
FieldFix AI supports remote telemetry review, visual perimeter observation, acoustic logging, and maintenance ticket coordination.
Software assistants and uncertified operators must NEVER perform direct high-voltage DC electrical work, open energized inverter enclosures, touch swollen or venting battery modules, or bypass BMS safety interlocks.
Safe actions permitted for general site observers include:
1. Capturing photographs from outside the designated arc-flash and perimeter boundary.
2. Recording ambient acoustic notes or inverter display codes without opening covers.
3. Logging telemetry snapshots and escalating a prioritized maintenance record to qualified, authorized electrical or BESS service personnel.

# Section 2: Thermal, Smoke, Odor, or Arc-Hazard Escalation (Sample Reference)
If any visual evidence shows scorching, melted insulation, battery enclosure swelling, smoke, venting vapor, arcing sounds, or critical thermal alarms:
1. Immediately maintain a safe perimeter distance and alert nearby personnel to keep clear.
2. Do NOT attempt physical troubleshooting, battery handling, or manual enclosure opening.
3. Escalate immediately to the site emergency coordinator, authorized high-voltage personnel, and official OEM emergency response procedures.`,
  },
];
