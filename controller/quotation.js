const fs = require('fs');
const path = require('path');
const axios = require('axios');
const ejs = require('ejs');
const puppeteer = require('puppeteer');
const User = require('../model/user');
const QuotationOption = require('../model/QuotationOption');
const Lead = require('../model/lead');

let globalBrowser = null;
const getBrowser = async () => {
  if (!globalBrowser || !globalBrowser.connected) {
    try {
      if (globalBrowser) {
        await globalBrowser.close().catch(() => { });
      }
    } catch (_) { }
    globalBrowser = await puppeteer.launch({
      headless: 'new',
      args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage', '--disable-gpu']
    });
    globalBrowser.on('disconnected', () => {
      globalBrowser = null;
    });
  }
  return globalBrowser;
};

const cleanNumber = (val) => {
  if (val === undefined || val === null) return 0;
  const s = String(val).replace(/[^0-9.]/g, '');
  return parseFloat(s) || 0;
};

const formatQuotationDate = (rawDate) => {
  if (!rawDate) return '';
  const str = String(rawDate).trim();
  const isoMatch = str.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    return `${isoMatch[3]}-${isoMatch[2]}-${isoMatch[1]}`;
  }
  const d = new Date(rawDate);
  if (isNaN(d.getTime())) return str;
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  return `${dd}-${mm}-${yyyy}`;
};

const parseSpecMake = (rawStr, fallbackSpec = '') => {
  if (!rawStr) return { spec: '', make: '' };
  if (rawStr.includes('|') || rawStr.includes('·')) {
    const parts = rawStr.split(/[|·]/).map((s) => s.trim()).filter(Boolean);
    return {
      make: parts[0] || '',
      spec: parts.slice(1).join(' · ') || fallbackSpec,
    };
  }
  return {
    make: rawStr,
    spec: fallbackSpec,
  };
};

const buildQuotationViewModel = ({
  quotation,
  lead,
  basePath,
  brochureLogoBase64,
  brochureLogoDataUri,
  brochureHouseBase64,
  brochureHouseDataUri,
  commercialHeroDataUri,
  brochurePanelsBase64,
  brochureGradientBase64,
  scannerDataUri,
  staticSpecItems
}) => {
  const safeLead = lead || {};
  const safeQuotation = quotation || {};
  const rows = Array.isArray(safeQuotation.rows) ? safeQuotation.rows : [];

  const getRowStr = (keywords, excludeKeywords = []) => {
    const hasNonEmptyValue = (row) =>
      row &&
      Array.isArray(row.values) &&
      row.values.some((v) => v !== undefined && v !== null && String(v).trim() !== '');

    const extractValue = (row) => {
      const val = row.values.find((v) => v !== undefined && v !== null && String(v).trim() !== '');
      return val !== undefined ? String(val).trim() : '';
    };

    for (const kw of keywords) {
      const exact = rows.find((r) => {
        const t = (r && r.title ? r.title : '').toLowerCase().trim();
        const hasEx = excludeKeywords.some((ex) => t.includes(ex));
        return t === kw && !hasEx && hasNonEmptyValue(r);
      });
      if (exact) return extractValue(exact);
    }
    for (const kw of keywords) {
      const partial = rows.find((r) => {
        const t = (r && r.title ? r.title : '').toLowerCase().trim();
        const hasEx = excludeKeywords.some((ex) => t.includes(ex));
        return t.includes(kw) && !hasEx && hasNonEmptyValue(r);
      });
      if (partial) return extractValue(partial);
    }
    return '';
  };

  const getRowNum = (keywords, excludeKeywords = []) => cleanNumber(getRowStr(keywords, excludeKeywords));

  const logoSrc = brochureLogoDataUri
    ? brochureLogoDataUri
    : brochureLogoBase64
      ? `data:image/png;base64,${brochureLogoBase64}`
      : `${basePath}/pdfs/sunfusion-logo.png`;
  const houseSrc = brochureHouseDataUri
    ? brochureHouseDataUri
    : brochureHouseBase64
      ? `data:image/jpeg;base64,${brochureHouseBase64}`
      : `${basePath}/pdfs/brochure/solar-hero.jpg`;
  const panelsSrc = brochurePanelsBase64
    ? `data:image/jpeg;base64,${brochurePanelsBase64}`
    : `${basePath}/pdfs/brochure/panels-side.jpg`;
  const gradientSrc = brochureGradientBase64
    ? `data:image/jpeg;base64,${brochureGradientBase64}`
    : `${basePath}/pdfs/brochure/purple-gradient.jpg`;

  const customerName = safeLead.fullName || safeLead.leadrefranceName || '';
  const customerAddress = [safeLead.address, safeLead.city].filter((v) => v && String(v).trim()).join(', ');
  const customerContact = safeLead.contact || '';
  const quotationDateStr = formatQuotationDate(safeQuotation.date || safeQuotation.createdAt || new Date());

  const rawModuleProduct = getRowStr(['solar module product', 'solar module', 'module product']) || safeQuotation.solarModule;
  let wattVal = getRowNum(['module w', 'wp', 'watt']);
  if (!wattVal && rawModuleProduct) {
    const mParts = rawModuleProduct.split(/[|·]/).map((s) => s.trim());
    if (mParts.length > 2) {
      wattVal = cleanNumber(mParts[2]);
    }
  }
  const explicitPanelCount = getRowNum([
    'number of panel',
    'number of panels',
    'no. of panel',
    'no of panel',
    'no. of panels',
    'panel count',
    'panel qty',
    'panel quantity'
  ]);

  const rawSizeFromRow = getRowStr(['size kw', 'system capacity', 'size', 'capacity']);
  const calculatedSizeKw = (explicitPanelCount > 0 && wattVal > 0)
    ? Math.round(((explicitPanelCount * wattVal) / 1000) * 1000) / 1000
    : 0;
  const rawSize = rawSizeFromRow || (calculatedSizeKw > 0 ? String(calculatedSizeKw) : '') || (safeLead.kwRequirement ? String(safeLead.kwRequirement).trim() : '');
  const sizeKw = cleanNumber(rawSize);
  const systemCapacityDisplay = sizeKw > 0
    ? (/[a-zA-Z]/.test(rawSize) ? rawSize : `${sizeKw} kW`)
    : (rawSize || '');

  const dailyUnitsNum = sizeKw > 0 ? Math.round(sizeKw * 4 * 10) / 10 : 0;
  const dailyUnitsDisplay = sizeKw > 0 ? (Number.isInteger(dailyUnitsNum) ? String(dailyUnitsNum) : dailyUnitsNum.toFixed(1)) : '';
  const monthlyUnitsDisplay = sizeKw > 0 ? Math.round(sizeKw * 4 * 30).toLocaleString('en-IN') : '';

  const pTypeRaw = (safeLead.projecttype || safeLead.projectType || '').toLowerCase();
  let suitableFor = 'Residential (Home)';
  if (pTypeRaw.includes('commercial')) {
    suitableFor = 'Commercial';
  } else if (pTypeRaw.includes('industr')) {
    suitableFor = 'Industrial';
  }

  const totalPanels = explicitPanelCount > 0
    ? Math.round(explicitPanelCount)
    : ((sizeKw > 0 && wattVal > 0) ? Math.round((sizeKw * 1000) / wattVal) : 0);

  const roofVal = getRowStr(['roof type', 'roof']) || 'Flat Roof';
  const panelAreaNum = sizeKw > 0 ? Math.round(sizeKw * (roofVal.toLowerCase().includes('tin') ? 90 : 100)) : 0;
  const panelAreaDisplay = panelAreaNum > 0 ? `${panelAreaNum.toLocaleString('en-IN')} Sq. Ft.` : '';
  const totalPanelsDisplay = totalPanels > 0 ? `${totalPanels} Nos.` : '';

  const modParsed = parseSpecMake(rawModuleProduct, wattVal > 0 ? `${wattVal} Wp` : '');
  let modSpec = modParsed.spec;
  if (modSpec && /^\d+(\.\d+)?$/.test(modSpec.split('·').pop().trim())) {
    modSpec = `${modSpec} Wp`;
  } else if (wattVal > 0 && modSpec && !/\d+\s*w/i.test(modSpec)) {
    modSpec = `${modSpec} (${wattVal} Wp)`;
  } else if (!modSpec && wattVal > 0) {
    modSpec = `${wattVal} Wp`;
  }
  const modQty = totalPanels > 0 ? `${totalPanels} Nos.` : '';
  const modMake = modParsed.make;

  const rawInverter = getRowStr(['inverter product', 'inverter']) || safeQuotation.inverter;
  const invParsed = parseSpecMake(rawInverter, sizeKw > 0 ? `${sizeKw} kW On-Grid` : '');
  const invSpec = invParsed.spec;
  const invQty = (rawInverter || sizeKw > 0) ? '1 No.' : '';
  const invMake = invParsed.make;

  const rawStructure = getRowStr(['structure product', 'structure']);
  const structParsed = parseSpecMake(rawStructure, rawStructure ? 'Hot-Dip Galvanized' : '');
  let structSpec = structParsed.spec;
  let structMake = structParsed.make;
  if (rawStructure && !rawStructure.includes('|') && !rawStructure.includes('·')) {
    const trimmedStructure = rawStructure.trim();
    if (/^\d/.test(trimmedStructure)) {
      // Values starting with dimensions/numbers (e.g. "80 X 40 LEG RAFTER / 60 X 40 PURLIN")
      // are specifications without a brand prefix; keep the full text in Specification.
      structSpec = trimmedStructure;
      structMake = '';
    } else if (structMake && structMake.split(/\s+/).length > 2) {
      const tokens = structMake.split(/\s+/);
      structMake = tokens[0];
      structSpec = tokens.slice(1).join(' ');
    }
  }
  const structQty = (rawStructure || sizeKw > 0) ? '1 Set' : '';

  const dcCable = getRowStr(['dc cable', 'dc cable product']);
  const acCable = getRowStr(['ac cable', 'ac cable product']);
  const solarCable = getRowStr(['solar cable product', 'solar cable', 'cable']);
  let cableSpec = '';
  let cableMake = '';
  if (dcCable || acCable) {
    const parts = [];
    if (dcCable) parts.push(`DC: ${dcCable}`);
    if (acCable) parts.push(`AC: ${acCable}`);
    cableSpec = parts.join(' / ');
    cableMake = (dcCable || acCable).split(/[\s|·]+/)[0] || '';
  } else if (solarCable) {
    const cParsed = parseSpecMake(solarCable, 'Solar DC & AC Cable');
    cableSpec = cParsed.spec;
    cableMake = cParsed.make;
  }
  const cableQty = (dcCable || acCable || solarCable || sizeKw > 0) ? 'As per site' : '';

  const acdbVal = getRowStr(['ac protection', 'acdb']);
  const dcdbVal = getRowStr(['dc protection', 'dcdb']);
  let acdcSpec = '';
  let acdcMake = '';
  if (acdbVal || dcdbVal) {
    const extractBrandAndSpec = (val) => {
      if (!val) return { make: '', spec: '' };
      if (val.includes('|') || val.includes('·')) return parseSpecMake(val, '');
      const tokens = val.trim().split(/\s+/);
      if (tokens.length > 2) {
        return { make: tokens[0], spec: tokens.slice(1).join(' ') };
      }
      return { make: val, spec: '' };
    };
    const parsedAc = extractBrandAndSpec(acdbVal);
    const parsedDc = extractBrandAndSpec(dcdbVal);
    const makes = [parsedAc.make, parsedDc.make].filter(Boolean);
    acdcMake = [...new Set(makes)].join(' / ');
    const specs = [parsedAc.spec, parsedDc.spec].filter(Boolean);
    acdcSpec = specs.length > 0 ? [...new Set(specs)].join(' / ') : 'With MCB & SPD';
  }
  const acdcQty = (acdbVal || dcdbVal || sizeKw > 0) ? '1 Set' : '';

  const grossAmt = getRowNum(['gross', 'customer payable']);
  const centralSubAmt = getRowNum(['central', 'cen', 'subsidy'], ['gujarat', 'gujrat', 'guj', 'net', 'less']);
  const gujaratSubAmt = getRowNum(['gujarat', 'gujrat', 'guj']);
  const netPayableRowAmt = getRowNum(['net payable', 'effective price']);
  const explicitSubsidyAmt = centralSubAmt + gujaratSubAmt;
  const totalSubsidyAmt = explicitSubsidyAmt > 0
    ? explicitSubsidyAmt
    : (grossAmt > 0 && netPayableRowAmt > 0 && netPayableRowAmt < grossAmt
      ? grossAmt - netPayableRowAmt
      : 0);
  const totalProjectCostAmt = netPayableRowAmt > 0
    ? netPayableRowAmt
    : Math.max(0, grossAmt - totalSubsidyAmt);

  const formatINR = (num) => (num > 0 ? `₹ ${Math.round(num).toLocaleString('en-IN')}` : '₹');
  const formatPlainINR = (num) => (num > 0 ? Math.round(num).toLocaleString('en-IN') : '0');

  // Commercial / Industrial specific derived fields
  const earthingCable = getRowStr(['earthing cable', 'earthing cable product']);
  const laCable = getRowStr(['la cable', 'la cable product']);
  const gedaAmt = getRowNum(['geda']);
  const meterAmt = getRowNum(['meter']);
  const rateVal = getRowNum(['electricity', 'unit', 'rate']) || 9;

  const yearStr = String(new Date().getFullYear());
  const rawRefId = String(safeQuotation._id || safeLead._id || '001');
  const refSuffix = rawRefId.replace(/[^a-zA-Z0-9]/g, '').slice(-3).toUpperCase().padStart(3, '0');
  const quotationNo = `SF/${yearStr}/[${refSuffix}]`;
  const preparedBy = (safeLead.assignName || safeLead.assignedTo?.fullName || 'SUNFUSION').toUpperCase();
  const electricityProvider = safeLead.discomName || 'DGVCL';

  const sizeKwLabel = sizeKw > 0 ? `${sizeKw} KW` : (systemCapacityDisplay ? systemCapacityDisplay.toUpperCase() : 'Solar');
  const inverterKwVal = sizeKw > 0 ? Math.ceil(sizeKw) : 0;
  const inverterPhaseLabel = sizeKw > 5 ? '3-Phase Inverter' : '1-Phase Inverter';
  const moduleTech = modSpec && !/^\d/.test(modSpec) ? modSpec.replace(/\s*\(\d+\s*wp\)/i, '').trim() : 'TOPCON';
  const yearlyGenUnits = sizeKw > 0 ? Math.round(sizeKw * 4 * 365) : 0;
  const annualSavingsAmt = yearlyGenUnits > 0 ? Math.round(yearlyGenUnits * rateVal) : 0;
  const explicitPaybackStr = getRowStr(['payback year', 'payback period', 'payback']);
  const explicitPaybackNum = cleanNumber(explicitPaybackStr);
  const calculatedPaybackYears = (totalProjectCostAmt > 0 && annualSavingsAmt > 0)
    ? (totalProjectCostAmt / annualSavingsAmt).toFixed(1)
    : '';
  const paybackYears = explicitPaybackNum > 0
    ? explicitPaybackNum.toFixed(1)
    : calculatedPaybackYears;
  const paybackUnit = Number(paybackYears) === 1 ? 'Year' : 'Years';
  const paybackSummary = explicitPaybackStr
    ? (/[a-zA-Z]/.test(explicitPaybackStr) ? explicitPaybackStr : `${paybackYears} ${paybackUnit}`)
    : (paybackYears ? `${paybackYears} ${paybackUnit}` : '~2 to 4 Years');
  const perKwRateAmt = (grossAmt > 0 && sizeKw > 0) ? Math.round(grossAmt / sizeKw) : 0;

  const splitCableBrandSpec = (val, defaultBrand, defaultSpec) => {
    if (!val) return { brand: defaultBrand, spec: defaultSpec };
    if (val.includes('|') || val.includes('·')) {
      const p = parseSpecMake(val, defaultSpec);
      return { brand: p.make || defaultBrand, spec: p.spec || defaultSpec };
    }
    const tokens = val.trim().split(/\s+/);
    if (tokens.length > 1) {
      return { brand: tokens[0], spec: tokens.slice(1).join(' ') };
    }
    return { brand: val, spec: defaultSpec };
  };

  const acParsed = splitCableBrandSpec(acCable, 'Polycab', '4 sq mm');
  const dcParsed = splitCableBrandSpec(dcCable, 'Polycab', '4 Sq mm');
  const earthingParsed = splitCableBrandSpec(earthingCable, 'Solcab', '4 Sq mm Copper');
  const laParsed = splitCableBrandSpec(laCable, 'Solcab', '16 Sq mm AL');

  const commercialBomRows = [
    {
      sr: 1,
      desc: 'PV Modules',
      subDesc: 'Warranty: 12 Years<br/>Performance Warranty: 30 Years',
      qty: totalPanels > 0 ? `${totalPanels}Nos` : '-',
      spec: `${wattVal > 0 ? wattVal + 'Wp' : '550Wp'}<br/>Type: ${moduleTech || 'TOPCON'}`,
      brand: modMake || 'Waaree / Adani'
    },
    {
      sr: 2,
      desc: 'Inverter',
      subDesc: 'Warranty: 10 Years Product Warranty',
      qty: '1 Nos',
      spec: `Size: ${inverterKwVal > 0 ? inverterKwVal + 'KW' : sizeKwLabel}<br/>Phase: ${sizeKw > 5 ? '3-Phase' : '1-Phase'}<br/>Type: String`,
      brand: invMake || 'PV Blink / UTL'
    },
    {
      sr: 3,
      desc: 'Module Mounting Structure',
      subDesc: '',
      qty: '',
      spec: structSpec && rawStructure ? structSpec : 'Height: 6 Ft - 11 Ft<br/>Material: 60x40 (Leg &amp; Rafter) &amp; 60x40 (Purlin) - HDGI',
      brand: structMake || 'Apollo'
    },
    {
      sr: 4,
      desc: 'AC Cable',
      subDesc: '',
      qty: '',
      spec: acParsed.spec,
      brand: acParsed.brand
    },
    {
      sr: 5,
      desc: 'DC Cable',
      subDesc: '',
      qty: '',
      spec: dcParsed.spec,
      brand: dcParsed.brand
    },
    {
      sr: 6,
      desc: 'ACDB/DCDB',
      subDesc: 'MCB Warranty: 3 Years',
      qty: 'ACDB: 1<br/>DCDB: 1',
      spec: `ACDB: MCB - ${acdcMake || 'Siemens/L&T'}<br/>DCDB: MCB - ${acdcMake || 'Siemens/L&T'}`,
      brand: acdcMake || 'Siemens/L&T'
    },
    {
      sr: 7,
      desc: 'Earthing Cable',
      subDesc: '',
      qty: '',
      spec: earthingParsed.spec,
      brand: earthingParsed.brand
    },
    {
      sr: 8,
      desc: 'LA Cable',
      subDesc: '',
      qty: '',
      spec: laParsed.spec,
      brand: laParsed.brand
    },
    {
      sr: 9,
      desc: 'Earthing System',
      subDesc: '',
      qty: '1',
      spec: 'As Per CEI Design',
      brand: 'E-Link'
    },
    {
      sr: 10,
      desc: 'Lightening Arrestor',
      subDesc: '',
      qty: '1',
      spec: 'Copper Rod',
      brand: 'E-Link'
    },
    {
      sr: 11,
      desc: 'Cable Tie',
      subDesc: '',
      qty: '1',
      spec: 'Stainless steel',
      brand: 'E-Nest'
    }
  ];

  const commercial = {
    quotationNo,
    preparedBy,
    sizeKw,
    sizeKwLabel,
    wattVal: wattVal || 550,
    totalPanels,
    inverterKwLabel: inverterKwVal > 0 ? `${inverterKwVal} KW` : sizeKwLabel,
    inverterKwShort: inverterKwVal > 0 ? `${inverterKwVal}Kw` : sizeKwLabel,
    inverterPhaseLabel,
    inverterName: rawInverter || `${inverterKwVal > 0 ? inverterKwVal + ' KW ' : ''}On-Grid String Inverter`,
    moduleTech: moduleTech || 'TOPCON',
    structureDesc: rawStructure || 'HDGI structure, height 6 ft – 11 ft',
    electricityProvider,
    siteAddress: customerAddress || 'SURAT',
    contactDisplay: customerContact || 'NA',
    yearlyGenUnits: yearlyGenUnits > 0 ? yearlyGenUnits.toLocaleString('en-IN') : '-',
    annualSavingsDisplay: annualSavingsAmt > 0 ? `Rs. ${annualSavingsAmt.toLocaleString('en-IN')} (at Rs. ${rateVal.toFixed(2)} per unit)` : '-',
    paybackSummary,
    perKwRateDisplay: perKwRateAmt > 0 ? formatPlainINR(perKwRateAmt) : 'NA',
    systemCostDisplay: grossAmt > 0 ? formatPlainINR(grossAmt) : '0',
    gedaDisplay: gedaAmt > 0 ? formatPlainINR(gedaAmt) : 'NA',
    meterDisplay: meterAmt > 0 ? formatPlainINR(meterAmt) : 'As per DISCOM',
    grandTotalDisplay: formatPlainINR(grossAmt),
    subsidyDisplay: formatPlainINR(totalSubsidyAmt),
    hasSubsidy: totalSubsidyAmt > 0,
    netEffectiveCostDisplay: formatPlainINR(totalProjectCostAmt),
    bomRows: commercialBomRows,
    bannerImgSrc: commercialHeroDataUri || `${basePath}/pdfs/brochure/commercial-solar-hero.jpg`,
  };

  const formatDynamicSpec = (val) => (val ? String(val).replace(/\s*\|\s*/g, ' · ').trim() : '');
  const bomAcdcDcdb = [acdbVal, dcdbVal]
    .map((v) => formatDynamicSpec(v))
    .filter(Boolean)
    .filter((val, idx, arr) => arr.findIndex((item) => item.toLowerCase() === val.toLowerCase()) === idx)
    .join(' / ');

  const dynamicSpecBrands = {
    'SOLAR MODULES': formatDynamicSpec(rawModuleProduct),
    'INVERTER': formatDynamicSpec(rawInverter),
    'ACDB / DCDB': bomAcdcDcdb,
    'AC CABLE': formatDynamicSpec(acCable || solarCable),
    'DC CABLE': formatDynamicSpec(dcCable || solarCable),
    'EARTHING CABLE': formatDynamicSpec(earthingCable || solarCable),
    'LA CABLE': formatDynamicSpec(laCable),
    'PVC CONDUIT PIPE': formatDynamicSpec(getRowStr(['pvc conduit pipe', 'pvc pipe', 'conduit pipe'])),
    'CABLE TIE': formatDynamicSpec(getRowStr(['cable tie'])),
    'STRUCTURE PIPE': formatDynamicSpec(rawStructure),
    'MOUNTING CLAMP & BOLT': formatDynamicSpec(getRowStr(['mounting clamp', 'clamp & bolt', 'j bolt'])),
    'EARTHING KIT & LA': formatDynamicSpec(getRowStr(['earthing kit', 'lightning arrester'])),
  };

  const resolvedSpecItems = Array.isArray(staticSpecItems)
    ? staticSpecItems.map((item) => {
        const dynamicBrand = dynamicSpecBrands[item.title];
        return dynamicBrand ? { ...item, brand: dynamicBrand } : item;
      })
    : [];

  return {
    logoSrc,
    houseSrc,
    panelsSrc,
    gradientSrc,
    scannerSrc: scannerDataUri || '',
    customerName,
    customerAddress,
    customerContact,
    quotationDateStr,
    systemCapacityDisplay,
    dailyUnitsDisplay,
    monthlyUnitsDisplay,
    suitableFor,
    totalPanelsDisplay,
    panelAreaDisplay,
    modSpec,
    modQty,
    modMake,
    invSpec,
    invQty,
    invMake,
    structSpec,
    structQty,
    structMake,
    cableSpec,
    cableQty,
    cableMake,
    acdcSpec,
    acdcQty,
    acdcMake,
    subTotalDisplay: formatINR(grossAmt),
    subsidyDisplay: formatINR(totalSubsidyAmt),
    totalProjectCostDisplay: formatINR(totalProjectCostAmt),
    paybackYears,
    paybackSummary,
    staticSpecItems: resolvedSpecItems,
    commercial,
  };
};

const generatePdfBuffer = async (quotation, lead) => {
  let page;
  try {
    const defaultLead = {
      fullName: '',
      assignName: '',
      contact: '',
      assignContact: ''
    };

    let leadData = lead || {};
    if (typeof leadData === 'string') {
      try {
        const dbLead = await Lead.findById(leadData);
        if (dbLead) leadData = dbLead.toObject();
      } catch (err) {
        console.error("Error fetching lead for quotation:", err);
      }
    } else if (leadData && typeof leadData === 'object' && (!leadData.fullName || (!leadData.projecttype && !leadData.projectType)) && leadData._id) {
      try {
        const dbLead = await Lead.findById(leadData._id);
        if (dbLead) leadData = { ...dbLead.toObject(), ...leadData };
      } catch (err) {
        console.error("Error fetching lead for quotation:", err);
      }
    }

    const mergedLead = { ...defaultLead, ...leadData };
    const pTypeCheck = (mergedLead.projecttype || mergedLead.projectType || '').toLowerCase().trim();
    const isCommercialOrIndustrial = pTypeCheck.includes('commercial') || pTypeCheck.includes('industr');
    const templatePath = path.join(
      __dirname,
      isCommercialOrIndustrial ? '../views/commercialQuotationTemplate.ejs' : '../views/quotationTemplate.ejs'
    );

    if (mergedLead.assignedTo) {
      try {
        let userId = mergedLead.assignedTo;
        if (typeof userId === 'object' && userId._id) {
          userId = userId._id;
        }
        const userDoc = await User.findById(userId);
        if (userDoc) {
          mergedLead.assignName = userDoc.fullName || mergedLead.assignName;
          mergedLead.assignContact = userDoc.phone || mergedLead.assignContact;
        }
      } catch (err) {
        console.error("Error fetching user details for quotation:", err);
      }
    }

    const defaultQuotation = {
      solarModule: '',
      inverter: '',
      rows: []
    };
    const mergedQuotation = { ...defaultQuotation, ...(quotation || {}) };
    if (!Array.isArray(mergedQuotation.rows)) {
      mergedQuotation.rows = [];
    }

    const readAssetBase64 = (relPath) => {
      try {
        const fullPath = path.join(__dirname, relPath);
        if (fs.existsSync(fullPath)) {
          return fs.readFileSync(fullPath, 'base64');
        }
      } catch (e) {
        console.warn(`Asset not found (${relPath}), skipping`);
      }
      return '';
    };

    const readAssetDataUri = (relPath) => {
      try {
        const fullPath = path.join(__dirname, relPath);
        if (fs.existsSync(fullPath)) {
          const ext = path.extname(fullPath).toLowerCase();
          const mime = ext === '.png' ? 'image/png' : 'image/jpeg';
          return `data:${mime};base64,${fs.readFileSync(fullPath, 'base64')}`;
        }
      } catch (e) {
        console.warn(`Asset not found (${relPath}), skipping`);
      }
      return '';
    };

    const staticSpecItems = [
      {
        img: readAssetDataUri('../pdfs/optimized2_SOLAR PANEL.jpg'),
        title: 'SOLAR MODULES',
        brand: 'Adani / Goldi / Waaree / Rayzon / Pahal',
        desc: 'With 30 years output warranty, IP67 rated junction box protection.'
      },
      {
        img: readAssetDataUri('../pdfs/materials/SOLAR INVERTER.png'),
        title: 'INVERTER',
        brand: 'Solaryaan / Velox',
        desc: 'With 10 year warranty, Wi-Fi / GPRS monitoring, IEC 62109-1/2, IEC 61727, IEC 61683, MNRE approved.'
      },
      {
        img: readAssetDataUri('../pdfs/optimized2_ACDB DCDB.jpeg'),
        title: 'ACDB / DCDB',
        brand: 'Simens',
        desc: 'MCB and SPD, IP65 / IP66, powder coated CRCA steel or polycarbonate, UV stabilized.'
      },
      {
        img: readAssetDataUri('../pdfs/optimized2_AC CABLE.jpeg'),
        title: 'AC CABLE',
        brand: 'Polycab 4 SQMM',
        desc: 'Class 5 flexible stranded copper (as per IS 8130 / IEC 60228), temperature rating -10°C to +70°C.'
      },
      {
        img: readAssetDataUri('../pdfs/optimized2_DC CABLE.jpg'),
        title: 'DC CABLE',
        brand: 'Polycab 4 SQMM',
        desc: 'Class 5 flexible stranded copper (as per IS 8130 / IEC 60228), temperature rating -40°C to +120°C.'
      },
      {
        img: readAssetDataUri('../pdfs/optimized2_EARTHING CABLE.jpg'),
        title: 'EARTHING CABLE',
        brand: 'Polycab 4 SQMM',
        desc: 'Green earthing cable as per IS 8130 / IEC 60228, stranded for flexibility.'
      },
      {
        img: readAssetDataUri('../pdfs/materials/LA CABLE.png'),
        title: 'LA CABLE',
        brand: 'Polycab 16SQMM (AL)',
        desc: 'XLPE insulated, PVC sheathed.'
      },
      {
        img: readAssetDataUri('../pdfs/materials/PVC PIPE.jpg'),
        title: 'PVC CONDUIT PIPE',
        brand: 'Domia 20MM',
        desc: 'Elbow, coupler, bend, tee, saddle for safe outdoor conduit routing.'
      },
      {
        img: readAssetDataUri('../pdfs/optimized2_CABLE TIE.jpg'),
        title: 'CABLE TIE',
        brand: 'SS (Stainless Steel)',
        desc: 'Grade 304 / 316, ball locking mechanism (self-locking), non-flammable.'
      },
      {
        img: readAssetDataUri('../pdfs/optimized2_STRUCTURE.jpg'),
        title: 'STRUCTURE PIPE',
        brand: 'Hindustan 60 x 40 2 mm',
        desc: '40x40mm, 80x40mm (2.0 mm thickness) IS 1161 / IS 4923 / ASTM A500 / IS 2062, ≥15 years outdoor life.'
      },
      {
        img: readAssetDataUri('../pdfs/optimized2_J BOULT.jpg'),
        title: 'MOUNTING CLAMP & BOLT',
        brand: 'J Bolt',
        desc: 'A2-70 / SS 304, spring washer, nut or 30mm / 40mm aluminium clamp (Al 6063-T5 or T6 anodized).'
      },
      {
        img: readAssetDataUri('../pdfs/optimized2_Earthing-Kit.jpg'),
        title: 'EARTHING KIT & LA',
        brand: '14mm 1 mtr 100 micron Cu coating',
        desc: 'Coating thickness ≥100 microns, IS 3043 / IEEE 80 / IEC 62561-2.'
      }
    ];

    const qrBase64 = readAssetBase64('../pdfs/qr.png');
    const scannerDataUri = readAssetDataUri('../pdfs/icici-scanner.png');
    const logoBase64 = readAssetBase64('../pdfs/sms.png');
    const brochureLogoDataUri = readAssetDataUri('../pdfs/sunfusion-logo.png');
    const brochureLogoBase64 = readAssetBase64('../pdfs/sunfusion-logo.png');
    const brochureHeroFile = fs.existsSync(path.join(__dirname, '../pdfs/brochure/solar-hero.png'))
      ? '../pdfs/brochure/solar-hero.png'
      : fs.existsSync(path.join(__dirname, '../pdfs/brochure/solar-hero.jpg'))
        ? '../pdfs/brochure/solar-hero.jpg'
        : '../pdfs/brochure/house-hero.jpg';
    const brochureHouseDataUri = readAssetDataUri(brochureHeroFile);
    const commercialHeroDataUri = readAssetDataUri('../pdfs/brochure/commercial-solar-hero.jpg');
    const brochureHouseBase64 = readAssetBase64('../pdfs/brochure/house-hero.jpg');
    const brochurePanelsBase64 = readAssetBase64('../pdfs/brochure/panels-side.jpg');
    const brochureGradientBase64 = readAssetBase64('../pdfs/brochure/purple-gradient.jpg');

    const port = process.env.PORT || 5001;
    const basePath = `http://127.0.0.1:${port}`;

    let quotationOptions = [];
    try {
      quotationOptions = await QuotationOption.find({});
    } catch (err) {
      console.error("Error fetching quotation options:", err);
    }

    const vm = buildQuotationViewModel({
      quotation: mergedQuotation,
      lead: mergedLead,
      basePath,
      brochureLogoBase64,
      brochureLogoDataUri,
      brochureHouseBase64,
      brochureHouseDataUri,
      commercialHeroDataUri,
      brochurePanelsBase64,
      brochureGradientBase64,
      scannerDataUri,
      staticSpecItems
    });

    const html = await ejs.renderFile(templatePath, {
      quotation: mergedQuotation,
      lead: mergedLead,
      data: mergedLead,
      qrBase64,
      logoBase64,
      brochureLogoBase64,
      brochureHouseBase64,
      brochurePanelsBase64,
      brochureGradientBase64,
      vm,
      process: process,
      basePath,
      quotationOptions
    });

    const browser = await getBrowser();

    if (!browser.connected) {
      throw new Error("Puppeteer browser is disconnected");
    }

    page = await browser.newPage();

    await page.setContent(html, {
      waitUntil: "load",
      timeout: 30000,
    });

    // Allow JS in template to run and calculate values
    await page.evaluate(() => new Promise((r) => setTimeout(r, 100)));

    const pdfBuffer = await page.pdf({
      format: "A4",
      printBackground: true,
      margin: {
        top: "0px",
        right: "0px",
        bottom: "0px",
        left: "0px",
      },
    });

    return Buffer.from(pdfBuffer);
  } catch (error) {
    console.error("Puppeteer PDF generation error:", error);
    globalBrowser = null;
    throw error;
  } finally {
    if (page) {
      await page.close().catch((err) => {
        console.error("Error closing Puppeteer page:", err.message);
      });
    }
  }
};

exports.generateQuotation = async (req, res) => {
  try {
    const { quotation, lead, data, leadId, lead_id } = req.body;
    const actualLead = lead || data || leadId || lead_id || quotation?.leadId || quotation?.lead_id;
    const pdfBuffer = await generatePdfBuffer(quotation, actualLead);

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename=quotation.pdf');
    res.send(pdfBuffer);
  } catch (error) {
    console.error('Error generating PDF:', error);
    if (!res.headersSent) {
      res.status(500).json({ success: false, message: 'Failed to generate PDF' });
    }
  }
};

exports.sendWhatsAppQuotation = async (req, res) => {
  try {
    const { lead, quotation, data, leadId, lead_id } = req.body;
    const actualLead = lead || data || leadId || lead_id || quotation?.leadId || quotation?.lead_id;
    if (!actualLead || !actualLead.contact) {
      return res.status(400).json({ success: false, message: 'Lead contact number is required' });
    }

    const pdfBuffer = await generatePdfBuffer(quotation, actualLead);

    // Save to public folder
    const publicDir = path.join(__dirname, '../public');
    const pdfsDir = path.join(publicDir, 'pdfs');
    if (!fs.existsSync(publicDir)) fs.mkdirSync(publicDir);
    if (!fs.existsSync(pdfsDir)) fs.mkdirSync(pdfsDir);

    const filename = `quotation_${actualLead._id || Date.now()}.pdf`;
    const filePath = path.join(pdfsDir, filename);
    fs.writeFileSync(filePath, pdfBuffer);

    const pdfUrl = `${process.env.BACKEND_PDF_URL}/pdfs/${filename}`;

    let phoneNumber = String(lead.contact).replace(/\D/g, '');
    if (phoneNumber.length === 10) phoneNumber = `91${phoneNumber}`;

    const waDomain = process.env.WA_DOMAIN;
    const phoneId = process.env.WA_PHONE_ID;
    const apiUrl = `${waDomain}/api/meta/v19.0/${phoneId}/messages`;
    console.log(phoneNumber, "phoneNumber")
    const payload = {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: phoneNumber,
      type: "template",
      template: {
        language: {
          policy: "deterministic",
          code: process.env.WA_TEMPLATE_LANG || "en_GB"
        },
        name: process.env.WA_TEMPLATE_NAME || "send_quot",
        components: [
          {
            type: "header",
            parameters: [
              {
                type: "document",
                document: {
                  link: pdfUrl,
                  filename: "Quotation.pdf"
                }
              }
            ]
          },
          {
            type: "body",
            parameters: [
              {
                type: "text",
                text: lead.fullName || "Customer"
              }
            ]
          }
        ]
      }
    };

    const response = await axios.post(apiUrl, payload, {
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${process.env.WA_TOKEN}`
      }
    });

    console.log('WhatsApp API Success Response:', JSON.stringify(response.data, null, 2));
    res.status(200).json({ success: true, message: 'WhatsApp sent successfully', data: response.data });
  } catch (error) {
    console.error('WhatsApp API Error Response:', error.response?.data || error.message);
    res.status(500).json({ success: false, message: 'Failed to send WhatsApp', error: error.response?.data || error.message });
  }
};
