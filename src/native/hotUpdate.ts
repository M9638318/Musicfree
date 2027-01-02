/**
 * 增量更新原生桥：包裹裸 codegen spec（`./specs/NativeHotUpdate`）。
 * Android-only；其它平台 available=false、方法返回安全默认值。
 */
import { Platform } from 'react-native';

import Native from './specs/NativeHotUpdate';

export interface NativeHotUpdateBridge {
    readonly available: boolean;
    getHostVersion(): string;
    getStatus(): Promise<string>;
    install(
        filePath: string,
        expectedSha256: string,
        version: string,
        minHostVersion: string,
    ): Promise<string>;
    rollback(): Promise<string>;
    restart(): void;
}

const available = Platform.OS === 'android' && Native != null;

export const nativeHotUpdate: NativeHotUpdateBridge = available
    ? {
          available: true,
          getHostVersion: () => Native!.getHostVersion(),
          getStatus: () => Native!.getStatus(),
          install: (filePath, expectedSha256, version, minHostVersion) =>
              Native!.install(
                  filePath,
                  expectedSha256,
                  version,
                  minHostVersion,
              ),
          rollback: () => Native!.rollback(),
          restart: () => Native!.restart(),
      }
    : {
          available: false,
          getHostVersion: () => 'host-0',
          getStatus: () =>
              Promise.resolve(
                  JSON.stringify({
                      hostVersion: 'host-0',
                      activeVersion: null,
                      activeSha256: null,
                      usingPatch: false,
                  }),
              ),
          install: () => Promise.reject(new Error('hot update unavailable')),
          rollback: () => Promise.reject(new Error('hot update unavailable')),
          restart: () => {},
      };
