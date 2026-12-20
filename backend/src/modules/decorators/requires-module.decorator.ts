import { SetMetadata } from '@nestjs/common';
import { ModuleKey } from '../../../core/modules/module-keys';

export const REQUIRES_MODULE_KEY = 'requiresModule';
// One key, or several that are all needed (e.g. Transactions + a feature).
// A method's decorator replaces its class's.
export const RequiresModule = (...modules: ModuleKey[]) => SetMetadata(REQUIRES_MODULE_KEY, modules.length === 1 ? modules[0] : modules);
