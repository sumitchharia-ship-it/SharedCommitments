/**
 * Links the system hands to the app before Expo Router sees them.
 * A share from another app arrives as teamhome://dataUrl=…; the share itself
 * is read by the root layout, so the app just opens where it is.
 */
export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
  if (path.includes('dataUrl=')) return '/';
  return path;
}
