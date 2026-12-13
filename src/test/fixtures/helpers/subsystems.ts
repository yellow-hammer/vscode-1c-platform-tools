import * as fs from 'node:fs';
import type { SubsystemRoot } from '../../../features/metadata/metadataSubsystemFilter';
import { fixturePath } from './fixturePath';

export const subsystems: { designer: SubsystemRoot[]; edt: SubsystemRoot[] } = JSON.parse(
	fs.readFileSync(fixturePath('metadata', 'subsystems.json'), 'utf8')
);
