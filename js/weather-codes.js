/** WMO 4677 weather codes as Open-Meteo returns them, in plain words. */
export const WMO = {
  0: 'Clear sky', 1: 'Mainly clear', 2: 'Partly cloudy', 3: 'Overcast',
  45: 'Fog', 48: 'Freezing fog', 51: 'Light drizzle', 53: 'Drizzle',
  55: 'Heavy drizzle', 56: 'Freezing drizzle', 57: 'Heavy freezing drizzle',
  61: 'Light rain', 63: 'Rain', 65: 'Heavy rain',
  66: 'Freezing rain', 67: 'Heavy freezing rain',
  71: 'Light snow', 73: 'Snow', 75: 'Heavy snow', 77: 'Snow grains',
  80: 'Light showers', 81: 'Showers', 82: 'Violent showers',
  85: 'Snow showers', 86: 'Heavy snow showers',
  95: 'Thunderstorm', 96: 'Thunderstorm with hail', 99: 'Thunderstorm with heavy hail',
};

export const describe = (code) => WMO[code] ?? 'Unknown';

/** The broad condition that drives the background animation and sound. */
export function conditionFor(code) {
  if (code == null) return 'Clear';
  if (code >= 95) return 'Thunderstorm';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'Snow';
  if ((code >= 61 && code <= 67) || (code >= 80 && code <= 82)) return 'Rain';
  if (code >= 51 && code <= 57) return 'Drizzle';
  if (code === 45 || code === 48) return 'Fog';
  if (code === 2 || code === 3) return 'Clouds';
  return 'Clear';
}

/** Which icon in index.html's sprite to show. */
export function iconFor(code, isDay = true) {
  const c = conditionFor(code);
  if (c === 'Clear') return code === 1 ? (isDay ? 'partly' : 'moon') : isDay ? 'sun' : 'moon';
  if (c === 'Clouds') return code === 2 ? (isDay ? 'partly' : 'cloud') : 'cloud';
  return { Fog: 'fog', Drizzle: 'drizzle', Rain: 'rain', Snow: 'snow', Thunderstorm: 'storm' }[c];
}
