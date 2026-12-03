/**
 * Permissions-Policy başlığı.
 *
 * Site genelinde kamera, mikrofon ve konum kapalıdır. Kamerayla el takibi
 * yapan sayfalar (Air Harp, Air Piano, Air Drums) yalnızca kendi kökenimiz için kamerayı açar;
 * aksi hâlde tarayıcı izin penceresini hiç göstermez.
 */
export const DEFAULT_PERMISSIONS_POLICY = 'camera=(), microphone=(), geolocation=()';
export const CAMERA_PERMISSIONS_POLICY = 'camera=(self), microphone=(), geolocation=()';

const CAMERA_PATHS: readonly string[] = ['/air-harp', '/air-piano', '/air-drums'];

export function isCameraPath(pathname: string): boolean {
  return CAMERA_PATHS.some((p) => pathname === p || pathname.startsWith(p + '/'));
}

export function permissionsPolicyFor(pathname: string): string {
  return isCameraPath(pathname) ? CAMERA_PERMISSIONS_POLICY : DEFAULT_PERMISSIONS_POLICY;
}
