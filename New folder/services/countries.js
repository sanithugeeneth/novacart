const countryNames = new Map([
  ['SRI LANKA','LK'],['UNITED STATES','US'],['UNITED KINGDOM','GB'],
  ['AUSTRALIA','AU'],['CANADA','CA']
]);

export function countryCode(value) {
  const name = String(value ?? '').trim().toUpperCase();
  return countryNames.get(name) || name;
}

export function countryRates(raw) {
  const rates = JSON.parse(raw || '{}');
  return Object.fromEntries(Object.entries(rates).map(([key,value])=>[countryCode(key),value]));
}
