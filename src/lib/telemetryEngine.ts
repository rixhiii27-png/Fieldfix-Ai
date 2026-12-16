import {
  AnomalyRecord,
  DataProvenance,
  EquipmentAsset,
  HealthStatus,
  PreventiveScheduleItem,
  SimulationScenarioId,
  SubComponentInfo,
  TelemetryPoint,
  TrendAnalysis,
} from '../types/fieldfix';

export const SIMULATION_SCENARIOS: Array<{
  id: SimulationScenarioId;
  label: string;
  shortLabel: string;
  targetAssetId: string;
  targetComponentId: string;
  description: string;
}> = [
  {
    id: 'nominal',
    label: 'Normal Operation',
    shortLabel: 'Normal',
    targetAssetId: 'bess-01',
    targetComponentId: 'bms_rack_3',
    description: 'Balanced LFP rack voltages, nominal cooling airflow, and healthy PV MPPT yield.',
  },
  {
    id: 'bms_imbalance',
    label: 'Simulated Battery Imbalance',
    shortLabel: 'Battery Imbalance',
    targetAssetId: 'bess-01',
    targetComponentId: 'bms_rack_3',
    description: 'Progressive cell voltage divergence (>65 mV delta) on LFP Rack Module #3.',
  },
  {
    id: 'bms_thermal',
    label: 'Simulated Temperature Anomaly',
    shortLabel: 'Thermal Anomaly',
    targetAssetId: 'bess-01',
    targetComponentId: 'bms_rack_3',
    description: 'Sustained temperature climb on LFP Rack Module #3 approaching illustrative thermal warning limits.',
  },
  {
    id: 'inverter_overheat',
    label: 'Simulated Inverter Overheating',
    shortLabel: 'Inverter Overheat',
    targetAssetId: 'inv-04',
    targetComponentId: 'inv_igbt',
    description: 'Elevated IGBT heatsink temperature on String Inverter INV-04 causing output derating.',
  },
  {
    id: 'cooling_degradation',
    label: 'Simulated Cooling Degradation',
    shortLabel: 'Cooling Fan Drop',
    targetAssetId: 'bess-01',
    targetComponentId: 'bms_hvac',
    description: 'Reduced BMS cabinet HVAC fan speed (<1,350 RPM) with gradual enclosure heat buildup.',
  },
  {
    id: 'solar_drop',
    label: 'Simulated Solar String Drop',
    shortLabel: 'Solar String Drop',
    targetAssetId: 'pv-02',
    targetComponentId: 'pv_string_b',
    description: 'Sharp current and output drop on PV String B compared with adjacent String A under steady irradiance.',
  },
];

export const ILLUSTRATIVE_THRESHOLDS = {
  bmsTempWarnC: 48,
  bmsTempCritC: 58,
  bmsCellDeltaWarnMv: 45,
  bmsCellDeltaCritMv: 80,
  bmsFanMinRpm: 1450,
  invTempWarnC: 74,
  invTempCritC: 85,
  solarStringImbalancePct: 24,
  disclaimer:
    'Illustrative simulation threshold for demo evaluation only — always verify against official OEM operating limits.',
};

export const INITIAL_PREVENTIVE_SCHEDULE: PreventiveScheduleItem[] = [
  {
    id: 'pm-101',
    assetId: 'bess-01',
    assetName: 'LFP Battery Monitoring Cabinet — Bay A',
    task: 'Non-contact thermal review & cabinet air filter inspection',
    cadence: 'Monthly',
    nextDue: '2026-12-22',
    ownerRole: 'technician',
    note: 'Visual & enclosure intake check only; authorized personnel required for internal access.',
  },
  {
    id: 'pm-102',
    assetId: 'inv-04',
    assetName: 'Solar String Inverter Skid — South',
    task: 'Inverter cooling shroud airflow check & fault log archival',
    cadence: 'Bi-weekly',
    nextDue: '2026-12-19',
    ownerRole: 'technician',
    note: 'Review historical IGBT temperature logs against ambient profile.',
  },
  {
    id: 'pm-103',
    assetId: 'pv-02',
    assetName: 'Bifacial Solar PV Array — Block B',
    task: 'String-to-string yield comparison & surface soiling assessment',
    cadence: 'Quarterly',
    nextDue: '2027-01-05',
    ownerRole: 'manager',
    note: 'Schedule wash crew if String A/B yield drops >8% under clear sky.',
  },
];

function deterministicWave(step: number, period: number, amplitude: number): number {
  return Math.sin((step / period) * Math.PI * 2) * amplitude;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

export function generateTelemetryTick(
  assetId: string,
  step: number,
  scenario: SimulationScenarioId,
  scenarioElapsedSteps: number,
  nowMs: number = Date.now()
): TelemetryPoint {
  const ramp = Math.min(1, scenarioElapsedSteps / 8);
  const ambientTempC = round1(26.5 + deterministicWave(step, 40, 0.8));
  const irradianceWm2 = Math.round(780 + deterministicWave(step, 30, 32));
  const iso = new Date(nowMs).toISOString();

  if (assetId === 'bess-01') {
    const isImbalance = scenario === 'bms_imbalance';
    const isThermal = scenario === 'bms_thermal';
    const isCooling = scenario === 'cooling_degradation';

    const baseRackTemps = [
      30.4 + deterministicWave(step + 1, 24, 0.4),
      31.1 + deterministicWave(step + 3, 24, 0.4),
      31.8 + deterministicWave(step + 5, 24, 0.5),
      30.9 + deterministicWave(step + 7, 24, 0.4),
      30.2 + deterministicWave(step + 9, 24, 0.4),
      29.8 + deterministicWave(step + 11, 24, 0.4),
    ];

    if (isThermal) {
      baseRackTemps[2] += 28.5 * ramp + Math.max(0, scenarioElapsedSteps - 8) * 0.35;
      baseRackTemps[1] += 6.2 * ramp;
      baseRackTemps[3] += 5.4 * ramp;
    } else if (isCooling) {
      for (let i = 0; i < baseRackTemps.length; i++) {
        baseRackTemps[i] += 18.5 * ramp;
      }
    } else if (isImbalance) {
      baseRackTemps[2] += 8.2 * ramp;
    }

    const rackTempsC = baseRackTemps.map((t) => round1(Math.min(72, t)));
    const maxRackTemp = Math.max(...rackTempsC);

    const cellDeltaMv = Math.round(
      14 +
        deterministicWave(step, 18, 2.5) +
        (isImbalance ? 78 * ramp + Math.max(0, scenarioElapsedSteps - 8) * 1.1 : 0) +
        (isThermal ? 29 * ramp : 0)
    );

    const fanRpm = Math.round(
      isCooling
        ? Math.max(820, 2150 - 1180 * ramp)
        : isThermal
          ? 2200 + 980 * ramp
          : 2150 + deterministicWave(step, 20, 45)
    );

    const socPct = round1(Math.max(24, Math.min(96, 76.4 - step * 0.04)));
    const voltageV = round1(768.2 + deterministicWave(step, 25, 2.2) - (isImbalance ? 8.4 * ramp : 0));
    const currentA = round1(118.5 + deterministicWave(step, 16, 4.1));
    const powerKw = round1((voltageV * currentA) / 1000);

    return {
      timestamp: iso,
      epochMs: nowMs,
      provenance: 'simulated',
      voltageV,
      currentA,
      powerKw,
      tempC: maxRackTemp,
      ambientTempC,
      cellDeltaMv,
      socPct,
      fanRpm,
      efficiencyPct: round1(95.4 - (isThermal ? 2.4 * ramp : 0) - (isImbalance ? 1.8 * ramp : 0)),
      irradianceWm2,
      rackTempsC,
      stringCurrentsA: [0, 0],
    };
  }

  if (assetId === 'inv-04') {
    const isOverheat = scenario === 'inverter_overheat';
    const isSolarDrop = scenario === 'solar_drop';

    const tempC = round1(
      54.2 +
        deterministicWave(step, 22, 1.3) +
        (isOverheat ? 34.8 * ramp + Math.max(0, scenarioElapsedSteps - 8) * 0.25 : 0)
    );
    const fanRpm = Math.round(
      isOverheat ? 3180 + deterministicWave(step, 12, 40) : 1980 + deterministicWave(step, 18, 35)
    );
    const efficiencyPct = round1(
      97.8 + deterministicWave(step, 28, 0.2) - (isOverheat ? 6.4 * ramp : 0) - (isSolarDrop ? 3.2 * ramp : 0)
    );
    const voltageV = round1(678.5 + deterministicWave(step, 20, 4.5));
    const baseCurrent = 182.0 + deterministicWave(step, 25, 6.2);
    const derateFactor = isOverheat ? 1 - 0.24 * ramp : isSolarDrop ? 1 - 0.19 * ramp : 1;
    const currentA = round1(baseCurrent * derateFactor);
    const powerKw = round1(((voltageV * currentA) / 1000) * (efficiencyPct / 100));
    const stringA = round1(currentA * (isSolarDrop ? 0.62 : 0.5));
    const stringB = round1(currentA - stringA);

    return {
      timestamp: iso,
      epochMs: nowMs,
      provenance: 'simulated',
      voltageV,
      currentA,
      powerKw,
      tempC: Math.min(96, tempC),
      ambientTempC,
      cellDeltaMv: 0,
      socPct: 0,
      fanRpm,
      efficiencyPct,
      irradianceWm2,
      rackTempsC: [tempC, tempC - 4, tempC - 6, tempC - 5, tempC - 7, tempC - 8],
      stringCurrentsA: [stringA, stringB],
    };
  }

  // pv-02 Solar Array
  const isSolarDrop = scenario === 'solar_drop';
  const stringA = round1(142.5 + deterministicWave(step, 20, 4.0));
  const stringB = round1(
    (141.2 + deterministicWave(step + 2, 20, 3.8)) * (isSolarDrop ? 1 - 0.39 * ramp : 1)
  );
  const currentA = round1(stringA + stringB);
  const voltageV = round1(712.0 + deterministicWave(step, 26, 3.4) - (isSolarDrop ? 28.0 * ramp : 0));
  const powerKw = round1((voltageV * currentA) / 1000);
  const tempC = round1(43.5 + deterministicWave(step, 30, 1.1) + (isSolarDrop ? 7.5 * ramp : 0));

  return {
    timestamp: iso,
    epochMs: nowMs,
    provenance: 'simulated',
    voltageV,
    currentA,
    powerKw,
    tempC,
    ambientTempC,
    cellDeltaMv: 0,
    socPct: 0,
    fanRpm: 0,
    efficiencyPct: round1(isSolarDrop ? 79.4 - 9.5 * ramp : 94.2 + deterministicWave(step, 24, 0.4)),
    irradianceWm2,
    rackTempsC: [tempC, tempC, tempC, tempC, tempC, tempC],
    stringCurrentsA: [stringA, stringB],
  };
}

export function buildAssetComponents(assetId: string, latest: TelemetryPoint): SubComponentInfo[] {
  if (assetId === 'bess-01') {
    const rackComponents: SubComponentInfo[] = latest.rackTempsC.map((temp, idx) => {
      const rackNum = idx + 1;
      const isRack3 = rackNum === 3;
      const status: HealthStatus =
        temp >= ILLUSTRATIVE_THRESHOLDS.bmsTempCritC ||
        (isRack3 && latest.cellDeltaMv >= ILLUSTRATIVE_THRESHOLDS.bmsCellDeltaCritMv)
          ? 'critical'
          : temp >= ILLUSTRATIVE_THRESHOLDS.bmsTempWarnC ||
              (isRack3 && latest.cellDeltaMv >= ILLUSTRATIVE_THRESHOLDS.bmsCellDeltaWarnMv)
            ? 'warning'
            : 'nominal';
      return {
        id: `bms_rack_${rackNum}`,
        assetId,
        name: `LFP Battery Module Rack #${rackNum}`,
        code: `BESS01-R0${rackNum}`,
        subsystem: 'LFP Cell Stack & BMS Slave',
        nominalRange: '24–45 °C · ΔV < 45 mV (illustrative)',
        currentReadingLabel: `${temp.toFixed(1)} °C · ΔV ${isRack3 ? latest.cellDeltaMv : 12 + idx} mV`,
        status,
      };
    });

    const hvacStatus: HealthStatus =
      latest.fanRpm < 1100 ? 'critical' : latest.fanRpm < ILLUSTRATIVE_THRESHOLDS.bmsFanMinRpm ? 'warning' : 'nominal';

    return [
      ...rackComponents,
      {
        id: 'bms_hvac',
        assetId,
        name: 'Top Thermal Management & Fan Unit',
        code: 'BESS01-HVAC',
        subsystem: 'Active Enclosure Cooling',
        nominalRange: '1,800–2,800 RPM (illustrative)',
        currentReadingLabel: `${latest.fanRpm} RPM`,
        status: hvacStatus,
      },
      {
        id: 'bms_busbar',
        assetId,
        name: 'High-Voltage DC Bus & Protection Combiner',
        code: 'BESS01-DCBUS',
        subsystem: 'DC Power Distribution',
        nominalRange: '720–810 V DC (illustrative)',
        currentReadingLabel: `${latest.voltageV.toFixed(1)} V · ${latest.currentA.toFixed(1)} A`,
        status: latest.tempC >= ILLUSTRATIVE_THRESHOLDS.bmsTempCritC ? 'warning' : 'nominal',
      },
    ];
  }

  // Solar Inverter + PV Array shared digital twin components
  const igbtStatus: HealthStatus =
    latest.tempC >= ILLUSTRATIVE_THRESHOLDS.invTempCritC
      ? 'critical'
      : latest.tempC >= ILLUSTRATIVE_THRESHOLDS.invTempWarnC
        ? 'warning'
        : 'nominal';

  const [strA, strB] = latest.stringCurrentsA;
  const imbalancePct = strA > 0 ? Math.abs(((strA - strB) / strA) * 100) : 0;
  const stringBStatus: HealthStatus =
    imbalancePct >= 32 ? 'critical' : imbalancePct >= ILLUSTRATIVE_THRESHOLDS.solarStringImbalancePct ? 'warning' : 'nominal';

  return [
    {
      id: 'pv_string_a',
      assetId,
      name: 'Bifacial PV String A (North Row)',
      code: `${assetId.toUpperCase()}-STR-A`,
      subsystem: 'Solar Generation Array',
      nominalRange: 'String balance within 10% (illustrative)',
      currentReadingLabel: `${strA.toFixed(1)} A · ${latest.irradianceWm2} W/m²`,
      status: 'nominal',
    },
    {
      id: 'pv_string_b',
      assetId,
      name: 'Bifacial PV String B (South Row)',
      code: `${assetId.toUpperCase()}-STR-B`,
      subsystem: 'Solar Generation Array',
      nominalRange: 'String balance within 10% (illustrative)',
      currentReadingLabel: `${strB.toFixed(1)} A (${imbalancePct.toFixed(1)}% spread)`,
      status: stringBStatus,
    },
    {
      id: 'dc_combiner',
      assetId,
      name: 'DC String Combiner & Surge Box',
      code: `${assetId.toUpperCase()}-COMB`,
      subsystem: 'DC Collection & Protection',
      nominalRange: '640–740 V DC (illustrative)',
      currentReadingLabel: `${latest.voltageV.toFixed(1)} V DC`,
      status: stringBStatus === 'critical' ? 'warning' : 'nominal',
    },
    {
      id: 'inv_igbt',
      assetId,
      name: 'String Inverter IGBT Power Stage',
      code: `${assetId.toUpperCase()}-IGBT`,
      subsystem: 'DC/AC Power Conversion',
      nominalRange: '40–72 °C heatsink (illustrative)',
      currentReadingLabel: `${latest.tempC.toFixed(1)} °C · ${latest.efficiencyPct.toFixed(1)}% eff`,
      status: igbtStatus,
    },
    {
      id: 'inv_fan',
      assetId,
      name: 'Inverter Forced-Air Heatsink Blower',
      code: `${assetId.toUpperCase()}-FAN`,
      subsystem: 'Inverter Thermal Cooling',
      nominalRange: '1,600–3,200 RPM (illustrative)',
      currentReadingLabel: `${latest.fanRpm || 1950} RPM`,
      status: igbtStatus === 'critical' ? 'warning' : 'nominal',
    },
  ];
}

export function evaluateAssetAnomalies(asset: EquipmentAsset): AnomalyRecord[] {
  const t = asset.latest;
  const now = t.timestamp;
  const anomalies: AnomalyRecord[] = [];

  if (asset.category === 'bms_cabinet') {
    if (t.tempC >= ILLUSTRATIVE_THRESHOLDS.bmsTempWarnC) {
      const crit = t.tempC >= ILLUSTRATIVE_THRESHOLDS.bmsTempCritC;
      const hottestIdx = t.rackTempsC.indexOf(Math.max(...t.rackTempsC));
      const rackNum = hottestIdx >= 0 ? hottestIdx + 1 : 3;
      anomalies.push({
        id: `anom-${asset.id}-temp`,
        assetId: asset.id,
        assetCode: asset.assetCode,
        assetName: asset.name,
        componentId: `bms_rack_${rackNum}`,
        componentName: `LFP Battery Module Rack #${rackNum}`,
        ruleTriggered: crit ? 'BMS Rack Thermal Limit Exceeded' : 'BMS Rack Elevated Temperature Drift',
        ruleFormula: `max(rackTempsC) >= ${crit ? ILLUSTRATIVE_THRESHOLDS.bmsTempCritC : ILLUSTRATIVE_THRESHOLDS.bmsTempWarnC} °C`,
        thresholdDisclaimer: ILLUSTRATIVE_THRESHOLDS.disclaimer,
        severity: crit ? 'critical' : 'high',
        provenance: t.provenance,
        observedValue: `${t.tempC.toFixed(1)} °C`,
        thresholdValue: `${crit ? ILLUSTRATIVE_THRESHOLDS.bmsTempCritC : ILLUSTRATIVE_THRESHOLDS.bmsTempWarnC} °C`,
        status: 'open',
        summary: `Rack #${rackNum} reached ${t.tempC.toFixed(1)} °C under ${t.provenance.toUpperCase()} telemetry. Recommend remote monitoring review and authorized personnel escalation.`,
        createdAt: now,
        updatedAt: now,
      });
    }

    if (t.cellDeltaMv >= ILLUSTRATIVE_THRESHOLDS.bmsCellDeltaWarnMv) {
      const crit = t.cellDeltaMv >= ILLUSTRATIVE_THRESHOLDS.bmsCellDeltaCritMv;
      anomalies.push({
        id: `anom-${asset.id}-delta`,
        assetId: asset.id,
        assetCode: asset.assetCode,
        assetName: asset.name,
        componentId: 'bms_rack_3',
        componentName: 'LFP Battery Module Rack #3',
        ruleTriggered: crit ? 'Severe Cell Voltage Divergence' : 'Cell Voltage Imbalance Drift',
        ruleFormula: `cellDeltaMv >= ${crit ? ILLUSTRATIVE_THRESHOLDS.bmsCellDeltaCritMv : ILLUSTRATIVE_THRESHOLDS.bmsCellDeltaWarnMv} mV`,
        thresholdDisclaimer: ILLUSTRATIVE_THRESHOLDS.disclaimer,
        severity: crit ? 'critical' : 'medium',
        provenance: t.provenance,
        observedValue: `${t.cellDeltaMv} mV`,
        thresholdValue: `${crit ? ILLUSTRATIVE_THRESHOLDS.bmsCellDeltaCritMv : ILLUSTRATIVE_THRESHOLDS.bmsCellDeltaWarnMv} mV`,
        status: 'open',
        summary: `Cell voltage spread reached ${t.cellDeltaMv} mV on Rack #3. Early passive/active balancing review advised via authorized BMS procedures.`,
        createdAt: now,
        updatedAt: now,
      });
    }

    if (t.fanRpm > 0 && t.fanRpm < ILLUSTRATIVE_THRESHOLDS.bmsFanMinRpm) {
      const crit = t.fanRpm < 1100;
      anomalies.push({
        id: `anom-${asset.id}-fan`,
        assetId: asset.id,
        assetCode: asset.assetCode,
        assetName: asset.name,
        componentId: 'bms_hvac',
        componentName: 'Top Thermal Management & Fan Unit',
        ruleTriggered: 'BMS Cooling Airflow Degradation',
        ruleFormula: `fanRpm < ${ILLUSTRATIVE_THRESHOLDS.bmsFanMinRpm} RPM`,
        thresholdDisclaimer: ILLUSTRATIVE_THRESHOLDS.disclaimer,
        severity: crit ? 'high' : 'medium',
        provenance: t.provenance,
        observedValue: `${t.fanRpm} RPM`,
        thresholdValue: `${ILLUSTRATIVE_THRESHOLDS.bmsFanMinRpm} RPM`,
        status: 'open',
        summary: `Enclosure cooling fan speed dropped to ${t.fanRpm} RPM, correlating with rising internal cabinet temperature.`,
        createdAt: now,
        updatedAt: now,
      });
    }
  }

  if (asset.category === 'solar_inverter' && t.tempC >= ILLUSTRATIVE_THRESHOLDS.invTempWarnC) {
    const crit = t.tempC >= ILLUSTRATIVE_THRESHOLDS.invTempCritC;
    anomalies.push({
      id: `anom-${asset.id}-igbt`,
      assetId: asset.id,
      assetCode: asset.assetCode,
      assetName: asset.name,
      componentId: 'inv_igbt',
      componentName: 'String Inverter IGBT Power Stage',
      ruleTriggered: crit ? 'Inverter IGBT Thermal Derating Critical' : 'Inverter IGBT Temperature Advisory',
      ruleFormula: `igbtTempC >= ${crit ? ILLUSTRATIVE_THRESHOLDS.invTempCritC : ILLUSTRATIVE_THRESHOLDS.invTempWarnC} °C`,
      thresholdDisclaimer: ILLUSTRATIVE_THRESHOLDS.disclaimer,
      severity: crit ? 'critical' : 'high',
      provenance: t.provenance,
      observedValue: `${t.tempC.toFixed(1)} °C`,
      thresholdValue: `${crit ? ILLUSTRATIVE_THRESHOLDS.invTempCritC : ILLUSTRATIVE_THRESHOLDS.invTempWarnC} °C`,
      status: 'open',
      summary: `IGBT heatsink reached ${t.tempC.toFixed(1)} °C with conversion efficiency dropping to ${t.efficiencyPct.toFixed(1)}%.`,
      createdAt: now,
      updatedAt: now,
    });
  }

  if (asset.category === 'solar_array') {
    const [strA, strB] = t.stringCurrentsA;
    const imbalancePct = strA > 0 ? ((strA - strB) / strA) * 100 : 0;
    if (imbalancePct >= ILLUSTRATIVE_THRESHOLDS.solarStringImbalancePct) {
      anomalies.push({
        id: `anom-${asset.id}-string`,
        assetId: asset.id,
        assetCode: asset.assetCode,
        assetName: asset.name,
        componentId: 'pv_string_b',
        componentName: 'Bifacial PV String B (South Row)',
        ruleTriggered: 'Solar String Yield Asymmetry Detected',
        ruleFormula: `(I_StringA - I_StringB) / I_StringA >= ${ILLUSTRATIVE_THRESHOLDS.solarStringImbalancePct}%`,
        thresholdDisclaimer: ILLUSTRATIVE_THRESHOLDS.disclaimer,
        severity: imbalancePct >= 32 ? 'high' : 'medium',
        provenance: t.provenance,
        observedValue: `${imbalancePct.toFixed(1)}% drop`,
        thresholdValue: `${ILLUSTRATIVE_THRESHOLDS.solarStringImbalancePct}%`,
        status: 'open',
        summary: `String B current (${strB.toFixed(1)} A) trails String A (${strA.toFixed(1)} A) under ${t.irradianceWm2} W/m² irradiance.`,
        createdAt: now,
        updatedAt: now,
      });
    }
  }

  return anomalies;
}

export function computeDeterministicTrends(asset: EquipmentAsset): TrendAnalysis {
  const hist = asset.history;
  if (hist.length < 4) {
    return {
      thermalSlopeCPerMin: 0,
      cellDeltaSlopeMvPerMin: 0,
      zScoreTemp: 0,
      estimatedMinutesToThreshold: null,
      basisSummary: 'Collecting rolling window samples (minimum 4 readings required).',
    };
  }

  const recent = hist.slice(-10);
  const first = recent[0];
  const last = recent[recent.length - 1];
  const elapsedMin = Math.max(0.25, (last.epochMs - first.epochMs) / 60000);
  const thermalSlopeCPerMin = round1((last.tempC - first.tempC) / elapsedMin);
  const cellDeltaSlopeMvPerMin = round1((last.cellDeltaMv - first.cellDeltaMv) / elapsedMin);

  const temps = hist.slice(-20).map((p) => p.tempC);
  const mean = temps.reduce((a, b) => a + b, 0) / temps.length;
  const variance = temps.reduce((a, b) => a + (b - mean) ** 2, 0) / temps.length;
  const std = Math.max(0.3, Math.sqrt(variance));
  const zScoreTemp = round1((last.tempC - mean) / std);

  const threshold =
    asset.category === 'bms_cabinet'
      ? ILLUSTRATIVE_THRESHOLDS.bmsTempCritC
      : ILLUSTRATIVE_THRESHOLDS.invTempCritC;

  let estimatedMinutesToThreshold: number | null = null;
  if (thermalSlopeCPerMin > 0.25 && last.tempC < threshold) {
    estimatedMinutesToThreshold = Math.max(1, Math.round((threshold - last.tempC) / thermalSlopeCPerMin));
  }

  return {
    thermalSlopeCPerMin,
    cellDeltaSlopeMvPerMin,
    zScoreTemp,
    estimatedMinutesToThreshold,
    basisSummary: `Linear slope over last ${recent.length} samples & rolling ${temps.length}-sample Z-score (${asset.provenance.toUpperCase()} data).`,
  };
}

export function createInitialAssets(): EquipmentAsset[] {
  const now = Date.now();
  const defs: Array<{
    id: string;
    assetCode: string;
    name: string;
    category: EquipmentAsset['category'];
    twinModel: 'bms' | 'solar';
    nominalVoltageV: number;
    ratedPowerKw: number;
    capacityLabel: string;
  }> = [
    {
      id: 'bess-01',
      assetCode: 'BESS-01',
      name: 'LFP Battery Monitoring Cabinet — Bay A',
      category: 'bms_cabinet',
      twinModel: 'bms',
      nominalVoltageV: 768,
      ratedPowerKw: 240,
      capacityLabel: '480 kWh LFP · 6 Rack Modules',
    },
    {
      id: 'inv-04',
      assetCode: 'INV-04',
      name: 'Solar String Inverter Skid — South',
      category: 'solar_inverter',
      twinModel: 'solar',
      nominalVoltageV: 680,
      ratedPowerKw: 150,
      capacityLabel: '150 kW Dual-MPPT Inverter',
    },
    {
      id: 'pv-02',
      assetCode: 'PV-02',
      name: 'Bifacial Solar PV Array — Block B',
      category: 'solar_array',
      twinModel: 'solar',
      nominalVoltageV: 710,
      ratedPowerKw: 220,
      capacityLabel: '220 kWp Dual-String Array',
    },
  ];

  return defs.map((def) => {
    const history: TelemetryPoint[] = [];
    for (let i = 15; i >= 0; i--) {
      const point = generateTelemetryTick(def.id, 15 - i, 'nominal', 0, now - i * 4000);
      history.push(point);
    }
    const latest = history[history.length - 1];
    return {
      ...def,
      siteId: 'site-helios-west',
      healthStatus: 'nominal',
      provenance: 'simulated' as DataProvenance,
      latest,
      history,
      components: buildAssetComponents(def.id, latest),
    };
  });
}

export function deriveHealthStatus(anomalies: AnomalyRecord[]): HealthStatus {
  if (anomalies.some((a) => a.severity === 'critical')) return 'critical';
  if (anomalies.some((a) => a.severity === 'high' || a.severity === 'medium')) return 'warning';
  return 'nominal';
}
