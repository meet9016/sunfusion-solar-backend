const CITY = require("../model/city");

const OBJECT_ID_RE = /^[0-9a-fA-F]{24}$/;

/**
 * Normalizes known city names (e.g. Surat, Vyara/Vayara) for consistent filtering.
 */
const normalizeStockCity = (raw) => {
  if (!raw) return "";
  const trimmed = String(raw).trim();
  if (!trimmed) return "";
  if (/^surat$/i.test(trimmed)) return "Surat";
  if (/^vay?ara$/i.test(trimmed)) return "Vyara";
  return trimmed;
};

/**
 * Checks whether a transaction city matches the requested filter city.
 */
const cityMatchesFilter = (txCity, filterCity) => {
  const normFilter = normalizeStockCity(filterCity);
  if (!normFilter || normFilter.toLowerCase() === "all") return true;
  const normTx = normalizeStockCity(txCity);
  return normTx.toLowerCase() === normFilter.toLowerCase();
};

/**
 * Batch-resolves City ObjectIds stored on populated leadId.city fields.
 */
const buildLeadCityMap = async (transactions) => {
  const cityIds = [];
  transactions.forEach((tx) => {
    const rawLeadCity = tx?.leadId?.city;
    if (typeof rawLeadCity === "string" && OBJECT_ID_RE.test(rawLeadCity.trim())) {
      cityIds.push(rawLeadCity.trim());
    }
  });
  if (cityIds.length === 0) return {};
  const cities = await CITY.find({ _id: { $in: [...new Set(cityIds)] } })
    .select("cityName")
    .lean();
  const map = {};
  cities.forEach((c) => {
    map[c._id.toString()] = c.cityName;
  });
  return map;
};

/**
 * Resolves the normalized city string for a stock transaction.
 */
const resolveTransactionCity = (tx, leadCityMap = {}) => {
  if (tx?.city && String(tx.city).trim()) {
    return normalizeStockCity(tx.city);
  }
  const rawLeadCity = tx?.leadId?.city;
  if (rawLeadCity && typeof rawLeadCity === "object" && rawLeadCity.cityName) {
    return normalizeStockCity(rawLeadCity.cityName);
  }
  if (typeof rawLeadCity === "string" && rawLeadCity.trim()) {
    const trimmed = rawLeadCity.trim();
    if (OBJECT_ID_RE.test(trimmed)) {
      return normalizeStockCity(leadCityMap[trimmed] || "");
    }
    return normalizeStockCity(trimmed);
  }
  return "";
};

module.exports = {
  normalizeStockCity,
  cityMatchesFilter,
  buildLeadCityMap,
  resolveTransactionCity,
};
