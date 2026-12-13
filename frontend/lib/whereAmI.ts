/** Ask the phone where it is: precise first, then a rough fix, which works indoors. */
export function whereAmI(): Promise<GeolocationPosition> {
  const ask = (options: PositionOptions) =>
    new Promise<GeolocationPosition>((resolve, reject) => navigator.geolocation.getCurrentPosition(resolve, reject, options));
  return ask({ enableHighAccuracy: true, timeout: 8_000, maximumAge: 60_000 }).catch((err: GeolocationPositionError) =>
    err.code === err.PERMISSION_DENIED ? Promise.reject(err) : ask({ enableHighAccuracy: false, timeout: 15_000, maximumAge: 10 * 60_000 }),
  );
}
