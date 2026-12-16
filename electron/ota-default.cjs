function applyOtaDefault(data, defaultUrl) {
  if (!data.otaUrl && defaultUrl) data.otaUrl = defaultUrl;
  if (data.otaUrl) data.otaDefaultApplied = true;
  return data;
}

module.exports = { applyOtaDefault };
