/** Plugins of the native iPhone build. On other platforms these are never called. */
import { registerPlugin } from '@capacitor/core'
export const LocalNotifications = registerPlugin<any>('LocalNotifications')
export const Filesystem = registerPlugin<any>('Filesystem')
export const Share = registerPlugin<any>('Share')
