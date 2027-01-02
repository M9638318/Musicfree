/**
 * 增量更新（JS bundle 热替换）原生契约，Android only。
 * 状态与清单均为 JSON 文本，避免 codegen 复杂结构在 RN 版本间的差异；
 * 宿主在启动时读取已激活补丁并校验 SHA256，失败回退 APK 内置 bundle。
 */
import { TurboModuleRegistry, type TurboModule } from 'react-native';

export interface Spec extends TurboModule {
    /** 宿主版本标识，如 host-1；补丁清单 minHostVersion 须不高于此值 */
    getHostVersion(): string;
    /** 当前补丁状态的 JSON 文本，见 core/hotUpdate 的 HotUpdateStatus */
    getStatus(): Promise<string>;
    /**
     * 安装本地 bundle 文件：校验 minHostVersion、SHA256 后原子切换为激活补丁。
     * 失败以 E_HU_* 错误码 reject；成功返回最新状态 JSON。
     */
    install(
        filePath: string,
        expectedSha256: string,
        version: string,
        minHostVersion: string,
    ): Promise<string>;
    /** 删除已激活补丁，回退 APK 内置 bundle；返回最新状态 JSON */
    rollback(): Promise<string>;
    /** 重启应用进程以加载新 bundle */
    restart(): void;
}

export default TurboModuleRegistry.get<Spec>('NativeHotUpdate');
