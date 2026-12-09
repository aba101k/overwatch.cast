/** Site settings. Nothing here is secret: Overwatch ships no keys. */

/** A1Ai, which hosts the Overwatch agent. Must list this site in its CORS_ORIGINS and APP_ORIGINS. */
export const A1AI_BASE_URL = 'https://ai.aba1.art';

/** Where the page opens when there is no saved place and no place in the link. */
export const DEFAULT_PLACE = { name: 'Kigali', region: 'City of Kigali, Rwanda', lat: -1.9441, lon: 30.0619 };

/** Shown beside every hazard reading: Overwatch is not the official warning service. */
export const OFFICIAL_SERVICE = { name: 'Meteo Rwanda', url: 'https://www.meteorwanda.gov.rw' };
